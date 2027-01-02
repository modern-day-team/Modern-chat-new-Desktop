use mc_abi::{c_str, write_output};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::ffi::c_char;
use std::net::TcpStream;
use std::io::{self, Cursor, Read};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Message, WebSocket};

const VERSION: &[u8] = b"0.2.0\0";
const HEARTBEAT: Duration = Duration::from_secs(25);

type WsSocket = WebSocket<MaybeTlsStream<TcpStream>>;

static WS_RUNNING: AtomicBool = AtomicBool::new(false);
static WS_CONNECTED: AtomicBool = AtomicBool::new(false);
static WS_RECONNECTS: AtomicI32 = AtomicI32::new(0);
static WS_LAST_ERROR: Mutex<String> = Mutex::new(String::new());
static WS_QUEUE: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
static WS_SOCKET: Mutex<Option<Arc<Mutex<WsSocket>>>> = Mutex::new(None);

static UPLOAD_ACTIVE: AtomicBool = AtomicBool::new(false);
static UPLOAD_SENT: AtomicU64 = AtomicU64::new(0);
static UPLOAD_TOTAL: AtomicU64 = AtomicU64::new(0);
static UPLOAD_RESULT: Mutex<String> = Mutex::new(String::new());

/// 异步 REST 请求完成队列，避免同步网络等待阻塞 Electron 主进程事件循环
static REQ_RESULTS: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());

struct ProgressReader {
    inner: Cursor<Vec<u8>>,
    /// 报文中非文件部分（policy 字段 / multipart 边界）的字节数，不计入上传进度
    prefix: u64,
    sent: u64,
}

impl Read for ProgressReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.inner.read(buf)?;
        let before = self.inner.position() - n as u64;
        let end = before + n as u64;
        let add = end.saturating_sub(self.prefix)
            .saturating_sub(before.saturating_sub(self.prefix));
        if add > 0 {
            self.sent += add;
            UPLOAD_SENT.store(self.sent, Ordering::Relaxed);
        }
        Ok(n)
    }
}

fn set_upload_result(value: String) {
    if let Ok(mut guard) = UPLOAD_RESULT.lock() {
        *guard = value;
    }
}

fn ureq_response_json(result: Result<ureq::Response, ureq::Error>) -> Value {
    match result {
        Ok(resp) => {
            let status = resp.status();
            let text = resp.into_string().unwrap_or_default();
            json!({ "ok": true, "status": status, "body": text })
        }
        Err(ureq::Error::Status(code, resp)) => {
            let text = resp.into_string().unwrap_or_default();
            json!({ "ok": false, "status": code, "body": text })
        }
        Err(err) => {
            json!({ "ok": false, "status": 0, "body": format!("网络异常：{}", err) })
        }
    }
}

fn escape_form_str(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"").replace('\r', "").replace('\n', "")
}

fn boundary_of(tag: &str) -> String {
    format!("----mc-{}-{:x}", tag, std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0))
}

#[no_mangle]
pub extern "C" fn network_version() -> *const c_char {
    VERSION.as_ptr() as *const c_char
}

/// 执行一次纯网络请求，返回原始响应 JSON {"ok": bool, "status": u16, "body": string}。
/// 不做 URL 拼接、不做会话或文件存储。
fn do_request(method: &str, url: &str, headers: &str, body: &str, timeout_sec: i32) -> Value {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(timeout_sec.max(1) as u64))
        .build();

    let mut req = agent.request(method, url);
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(headers) {
        for (key, value) in map {
            if let Some(v) = value.as_str() {
                req = req.set(&key, v);
            }
        }
    }

    let result = if body.trim().is_empty() {
        req.call()
    } else {
        req.set("Content-Type", "application/json").send_string(body)
    };

    match result {
        Ok(resp) => {
            let status = resp.status();
            let text = resp.into_string().unwrap_or_default();
            json!({ "ok": true, "status": status, "body": text })
        }
        Err(ureq::Error::Status(code, resp)) => {
            let text = resp.into_string().unwrap_or_default();
            json!({ "ok": false, "status": code, "body": text })
        }
        Err(err) => {
            json!({ "ok": false, "status": 0, "body": format!("网络异常：{}", err) })
        }
    }
}

/// 同步网络请求（兼容旧调用）。
#[no_mangle]
pub extern "C" fn network_request(
    method: *const c_char,
    url: *const c_char,
    headers_json: *const c_char,
    body: *const c_char,
    timeout_sec: i32,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let response = do_request(
        &unsafe { c_str(method) },
        &unsafe { c_str(url) },
        &unsafe { c_str(headers_json) },
        &unsafe { c_str(body) },
        timeout_sec,
    );
    unsafe { write_output(&response.to_string(), out, cap) }
}

/// 后台线程发起网络请求，立即返回；结果由 network_request_poll 按 request_id 取出。
#[no_mangle]
pub extern "C" fn network_request_async(
    method: *const c_char,
    url: *const c_char,
    headers_json: *const c_char,
    body: *const c_char,
    timeout_sec: i32,
    request_id: i32,
) -> i32 {
    let method = unsafe { c_str(method) };
    let url = unsafe { c_str(url) };
    let headers = unsafe { c_str(headers_json) };
    let body = unsafe { c_str(body) };
    if url.is_empty() {
        return -1;
    }
    std::thread::spawn(move || {
        let mut response = do_request(&method, &url, &headers, &body, timeout_sec);
        response["id"] = json!(request_id);
        if let Ok(mut q) = REQ_RESULTS.lock() {
            q.push_back(response.to_string());
        }
    });
    0
}

/// 取出一条已完成的异步请求结果；无结果时输出空串并返回 0。
#[no_mangle]
pub extern "C" fn network_request_poll(out: *mut c_char, cap: i32) -> i32 {
    let item = REQ_RESULTS
        .lock()
        .ok()
        .and_then(|mut q| q.pop_front())
        .unwrap_or_default();
    unsafe { write_output(&item, out, cap) }
}

fn upload_multipart(
    url: &str,
    headers: &str,
    field: &str,
    filename: &str,
    bytes: &[u8],
    timeout_sec: i32,
) -> Value {
    let boundary = boundary_of("upload");
    let safe_name = filename.replace('"', "").replace('\r', "").replace('\n', "");
    let mut body: Vec<u8> = Vec::with_capacity(bytes.len() + 512);
    body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
    body.extend_from_slice(format!("Content-Disposition: form-data; name=\"{}\"; filename=\"{}\"\r\n", field, safe_name).as_bytes());
    body.extend_from_slice(b"Content-Type: application/octet-stream\r\n\r\n");
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(timeout_sec.max(5) as u64))
        .build();
    let mut req = agent.request("POST", &url);
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&headers) {
        for (key, value) in map {
            if let Some(v) = value.as_str() {
                req = req.set(&key, v);
            }
        }
    }
    req = req.set("Content-Type", &format!("multipart/form-data; boundary={}", boundary));
    // 显式 Content-Length：避免 ureq 使用 chunked，服务端与对象存储均要求已知长度
    req = req.set("Content-Length", &body.len().to_string());

    let response = ureq_response_json(req.send(ProgressReader { inner: Cursor::new(body), prefix: 0, sent: 0 }));
    UPLOAD_SENT.store(UPLOAD_TOTAL.load(Ordering::Relaxed), Ordering::Relaxed);
    response
}

/// 对象存储 POST policy 表单直传：policy 字段全部在 file 之前，不带站点认证头。
fn upload_direct_post(
    post_url: &str,
    fields_json: &str,
    filename: &str,
    bytes: &[u8],
    content_type: &str,
    timeout_sec: i32,
) -> Value {
    let boundary = boundary_of("direct");
    let mut body: Vec<u8> = Vec::with_capacity(bytes.len() + 1024);
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(fields_json) {
        for (key, value) in map {
            if let Some(v) = value.as_str() {
                body.extend_from_slice(format!(
                    "--{}\r\nContent-Disposition: form-data; name=\"{}\"\r\n\r\n{}\r\n",
                    boundary, escape_form_str(&key), v
                ).as_bytes());
            }
        }
    }
    let ct = if content_type.trim().is_empty() { "application/octet-stream" } else { content_type };
    body.extend_from_slice(format!(
        "--{}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{}\"\r\nContent-Type: {}\r\n\r\n",
        boundary, escape_form_str(filename), escape_form_str(ct)
    ).as_bytes());
    let file_start = body.len() as u64;
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(timeout_sec.max(5) as u64))
        .build();
    let response = ureq_response_json(
        agent.request("POST", post_url)
            .set("Content-Type", &format!("multipart/form-data; boundary={}", boundary))
            .set("Content-Length", &body.len().to_string())
            .send(ProgressReader { inner: Cursor::new(body), prefix: file_start, sent: 0 })
    );
    UPLOAD_SENT.store(UPLOAD_TOTAL.load(Ordering::Relaxed), Ordering::Relaxed);
    response
}

/// 对象存储预签名 PUT 直传：只带签名所需的 Content-Type，不带站点认证头。
fn upload_direct_put(
    upload_url: &str,
    content_type: &str,
    bytes: Vec<u8>,
    timeout_sec: i32,
) -> Value {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(timeout_sec.max(5) as u64))
        .build();
    let response = ureq_response_json(
        agent.request("PUT", upload_url)
            .set("Content-Type", content_type)
            .set("Content-Length", &bytes.len().to_string())
            .send(ProgressReader { inner: Cursor::new(bytes), prefix: 0, sent: 0 })
    );
    UPLOAD_SENT.store(UPLOAD_TOTAL.load(Ordering::Relaxed), Ordering::Relaxed);
    response
}

fn load_upload_bytes(file_path: &str, data_base64: &str) -> Result<Vec<u8>, String> {
    if !file_path.trim().is_empty() {
        return std::fs::read(file_path).map_err(|e| format!("读取文件失败：{}", e));
    }
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.decode(data_base64.as_bytes())
        .map_err(|e| format!("数据解码失败：{}", e))
}

/// 启动对象存储直传（POST policy 或预签名 PUT），立即返回；进度与结果由 network_upload_progress 轮询。
#[no_mangle]
pub extern "C" fn network_upload_direct(
    mode: *const c_char,
    url: *const c_char,
    fields_json: *const c_char,
    file_path: *const c_char,
    data_base64: *const c_char,
    filename: *const c_char,
    content_type: *const c_char,
    timeout_sec: i32,
    _out: *mut c_char,
    _cap: i32,
) -> i32 {
    let mode = unsafe { c_str(mode) }.to_uppercase();
    let url = unsafe { c_str(url) };
    let fields = unsafe { c_str(fields_json) };
    let file_path = unsafe { c_str(file_path) };
    let data = unsafe { c_str(data_base64) };
    let filename = unsafe { c_str(filename) };
    let content_type = unsafe { c_str(content_type) };
    let bytes = match load_upload_bytes(&file_path, &data) {
        Ok(b) => b,
        Err(e) => {
            set_upload_result(json!({ "ok": false, "status": 0, "body": e }).to_string());
            return -1;
        }
    };
    UPLOAD_SENT.store(0, Ordering::Relaxed);
    UPLOAD_TOTAL.store(bytes.len() as u64, Ordering::Relaxed);
    set_upload_result(String::new());
    UPLOAD_ACTIVE.store(true, Ordering::SeqCst);
    std::thread::spawn(move || {
        let response = if mode == "PUT" {
            upload_direct_put(&url, &content_type, bytes, timeout_sec)
        } else {
            upload_direct_post(&url, &fields, &filename, &bytes, &content_type, timeout_sec)
        };
        set_upload_result(response.to_string());
        UPLOAD_ACTIVE.store(false, Ordering::SeqCst);
    });
    0
}

fn spawn_upload(url: String, headers: String, field: String, filename: String, bytes: Vec<u8>, timeout_sec: i32) {
    UPLOAD_SENT.store(0, Ordering::Relaxed);
    UPLOAD_TOTAL.store(bytes.len() as u64, Ordering::Relaxed);
    set_upload_result(String::new());
    UPLOAD_ACTIVE.store(true, Ordering::SeqCst);
    std::thread::spawn(move || {
        let response = upload_multipart(&url, &headers, &field, &filename, &bytes, timeout_sec);
        set_upload_result(response.to_string());
        UPLOAD_ACTIVE.store(false, Ordering::SeqCst);
    });
}

/// 启动本地文件上传，立即返回；进度与结果由 network_upload_progress 轮询。
#[no_mangle]
pub extern "C" fn network_upload_file(
    url: *const c_char,
    headers_json: *const c_char,
    file_path: *const c_char,
    field_name: *const c_char,
    filename: *const c_char,
    timeout_sec: i32,
    _out: *mut c_char,
    _cap: i32,
) -> i32 {
    let url = unsafe { c_str(url) };
    let headers = unsafe { c_str(headers_json) };
    let file_path = unsafe { c_str(file_path) };
    let field = {
        let v = unsafe { c_str(field_name) };
        if v.is_empty() { "file".to_string() } else { v }
    };
    let filename = unsafe { c_str(filename) };
    let bytes = match std::fs::read(&file_path) {
        Ok(b) => b,
        Err(e) => {
            set_upload_result(json!({ "ok": false, "status": 0, "body": format!("读取文件失败：{}", e) }).to_string());
            return -1;
        }
    };
    spawn_upload(url, headers, field, filename, bytes, timeout_sec);
    0
}

/// 启动内存字节上传（base64），立即返回；进度与结果由 network_upload_progress 轮询。
#[no_mangle]
pub extern "C" fn network_upload_bytes(
    url: *const c_char,
    headers_json: *const c_char,
    data_base64: *const c_char,
    field_name: *const c_char,
    filename: *const c_char,
    timeout_sec: i32,
    _out: *mut c_char,
    _cap: i32,
) -> i32 {
    use base64::Engine;
    let url = unsafe { c_str(url) };
    let headers = unsafe { c_str(headers_json) };
    let data = unsafe { c_str(data_base64) };
    let field = {
        let v = unsafe { c_str(field_name) };
        if v.is_empty() { "file".to_string() } else { v }
    };
    let filename = unsafe { c_str(filename) };
    let bytes = match base64::engine::general_purpose::STANDARD.decode(data.as_bytes()) {
        Ok(b) => b,
        Err(e) => {
            set_upload_result(json!({ "ok": false, "status": 0, "body": format!("数据解码失败：{}", e) }).to_string());
            return -1;
        }
    };
    spawn_upload(url, headers, field, filename, bytes, timeout_sec);
    0
}

/// 查询当前上传进度与最终结果：{"active":bool,"sent":u64,"total":u64,"result":string}
#[no_mangle]
pub extern "C" fn network_upload_progress(out: *mut c_char, cap: i32) -> i32 {
    let result = UPLOAD_RESULT.lock().map(|g| g.clone()).unwrap_or_default();
    let state = json!({
        "active": UPLOAD_ACTIVE.load(Ordering::SeqCst),
        "sent": UPLOAD_SENT.load(Ordering::Relaxed),
        "total": UPLOAD_TOTAL.load(Ordering::Relaxed),
        "result": result
    });
    unsafe { write_output(&state.to_string(), out, cap) }
}

fn set_last_error(msg: String) {
    if let Ok(mut guard) = WS_LAST_ERROR.lock() {
        *guard = msg;
    }
}

/// 启动 WebSocket 后台连接（自动心跳与断线重连），收到的帧进入队列由 network_ws_poll 取出。
#[no_mangle]
pub extern "C" fn network_ws_start(url: *const c_char, token: *const c_char) -> i32 {
    let url = unsafe { c_str(url) };
    let token = unsafe { c_str(token) };
    if url.is_empty() || token.is_empty() {
        return -1;
    }

    network_ws_stop();
    WS_RUNNING.store(true, Ordering::SeqCst);
    WS_RECONNECTS.store(0, Ordering::SeqCst);
    set_last_error(String::new());

    std::thread::spawn(move || {
        let mut delay = Duration::from_secs(1);
        while WS_RUNNING.load(Ordering::SeqCst) {
            let sep = if url.contains('?') { '&' } else { '?' };
            let full_url = format!(
                "{}{}token={}&platform=desktop&clientType=modern-chat-electron&appVersion=0.2.0",
                url, sep, token
            );

            match tungstenite::connect(&full_url) {
                Ok((mut socket, _)) => {
                    WS_CONNECTED.store(true, Ordering::SeqCst);
                    set_last_error(String::new());
                    match socket.get_mut() {
                        MaybeTlsStream::Plain(tcp) => {
                            let _ = tcp.set_read_timeout(Some(Duration::from_millis(500)));
                        }
                        MaybeTlsStream::Rustls(stream) => {
                            let _ = stream.get_mut().set_read_timeout(Some(Duration::from_millis(500)));
                        }
                        _ => {}
                    }
                    let shared = Arc::new(Mutex::new(socket));
                    if let Ok(mut guard) = WS_SOCKET.lock() {
                        *guard = Some(shared.clone());
                    }
                    let mut last_ping = Instant::now();

                    while WS_RUNNING.load(Ordering::SeqCst) {
                        let read_result = match shared.lock() {
                            Ok(mut s) => s.read(),
                            Err(_) => break,
                        };
                        match read_result {
                            Ok(Message::Text(text)) => {
                                if let Ok(mut q) = WS_QUEUE.lock() {
                                    q.push_back(text.to_string());
                                }
                            }
                            Ok(Message::Ping(_)) | Ok(Message::Pong(_)) => {}
                            Ok(Message::Close(_)) | Err(tungstenite::Error::ConnectionClosed) | Err(tungstenite::Error::AlreadyClosed) => {
                                break;
                            }
                            Err(tungstenite::Error::Io(ref e))
                                if e.kind() == std::io::ErrorKind::WouldBlock
                                    || e.kind() == std::io::ErrorKind::TimedOut => {}
                            Err(e) => {
                                set_last_error(e.to_string());
                                break;
                            }
                            _ => {}
                        }

                        if last_ping.elapsed() >= HEARTBEAT {
                            last_ping = Instant::now();
                            if let Ok(mut s) = shared.lock() {
                                if s.send(Message::Text(r#"{"type":"ping"}"#.into())).is_err() {
                                    break;
                                }
                            }
                        }
                    }

                    WS_CONNECTED.store(false, Ordering::SeqCst);
                    if let Ok(mut guard) = WS_SOCKET.lock() {
                        *guard = None;
                    }
                }
                Err(e) => {
                    WS_CONNECTED.store(false, Ordering::SeqCst);
                    set_last_error(e.to_string());
                }
            }

            if !WS_RUNNING.load(Ordering::SeqCst) {
                break;
            }
            WS_RECONNECTS.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(delay);
            delay = (delay * 2).min(Duration::from_secs(30));
        }
        WS_CONNECTED.store(false, Ordering::SeqCst);
    });
    0
}

/// 停止 WebSocket 连接与重连循环。
#[no_mangle]
pub extern "C" fn network_ws_stop() -> i32 {
    WS_RUNNING.store(false, Ordering::SeqCst);
    WS_CONNECTED.store(false, Ordering::SeqCst);
    if let Ok(mut q) = WS_QUEUE.lock() {
        q.clear();
    }
    if let Ok(mut guard) = WS_SOCKET.lock() {
        if let Some(shared) = guard.take() {
            if let Ok(mut s) = shared.lock() {
                let _ = s.close(None);
            }
        }
    }
    0
}

/// 取出一条收到的服务端帧；无帧时输出空串并返回 0。
#[no_mangle]
pub extern "C" fn network_ws_poll(out: *mut c_char, cap: i32) -> i32 {
    let frame = match WS_QUEUE.lock() {
        Ok(mut q) => q.pop_front().unwrap_or_default(),
        Err(_) => String::new(),
    };
    unsafe { write_output(&frame, out, cap) }
}

/// 发送客户端 JSON 帧。
#[no_mangle]
pub extern "C" fn network_ws_send(frame_json: *const c_char) -> i32 {
    let text = unsafe { c_str(frame_json) };
    if text.trim().is_empty() {
        return -1;
    }
    let socket = match WS_SOCKET.lock() {
        Ok(g) => g.clone(),
        Err(_) => return -1,
    };
    let shared = match socket {
        Some(s) => s,
        None => return -1,
    };
    let result = match shared.lock() {
        Ok(mut s) => match s.send(Message::Text(text.into())) {
            Ok(()) => 0,
            Err(_) => -1,
        },
        Err(_) => -1,
    };
    result
}

/// 查询连接状态 JSON：{"running":bool,"connected":bool,"reconnects":int,"lastError":string}
#[no_mangle]
pub extern "C" fn network_ws_status(out: *mut c_char, cap: i32) -> i32 {
    let status = json!({
        "running": WS_RUNNING.load(Ordering::SeqCst),
        "connected": WS_CONNECTED.load(Ordering::SeqCst),
        "reconnects": WS_RECONNECTS.load(Ordering::SeqCst),
        "lastError": WS_LAST_ERROR.lock().ok().map(|g| g.clone()).unwrap_or_default()
    });
    unsafe { write_output(&status.to_string(), out, cap) }
}
