use mc_abi::{c_str, write_output};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::ffi::c_char;
use std::net::TcpStream;
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Message, WebSocket};

const VERSION: &[u8] = b"0.0.1\0";
const HEARTBEAT: Duration = Duration::from_secs(25);

type WsSocket = WebSocket<MaybeTlsStream<TcpStream>>;

static WS_RUNNING: AtomicBool = AtomicBool::new(false);
static WS_CONNECTED: AtomicBool = AtomicBool::new(false);
static WS_RECONNECTS: AtomicI32 = AtomicI32::new(0);
static WS_LAST_ERROR: Mutex<String> = Mutex::new(String::new());
static WS_QUEUE: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
static WS_SOCKET: Mutex<Option<Arc<Mutex<WsSocket>>>> = Mutex::new(None);

#[no_mangle]
pub extern "C" fn network_version() -> *const c_char {
    VERSION.as_ptr() as *const c_char
}

/// 纯网络请求：只接受完整 URL、请求头 JSON 与请求体，返回原始响应 JSON
/// {"ok": bool, "status": u16, "body": string}。不做 URL 拼接、不做会话或文件存储。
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
    let method = unsafe { c_str(method) };
    let url = unsafe { c_str(url) };
    let headers = unsafe { c_str(headers_json) };
    let body = unsafe { c_str(body) };

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(timeout_sec.max(1) as u64))
        .build();

    let mut req = agent.request(&method, &url);
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&headers) {
        for (key, value) in map {
            if let Some(v) = value.as_str() {
                req = req.set(&key, v);
            }
        }
    }

    let result = if body.trim().is_empty() {
        req.call()
    } else {
        req.set("Content-Type", "application/json").send_string(&body)
    };

    let response = match result {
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
    };

    unsafe { write_output(&response.to_string(), out, cap) }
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
                "{}{}token={}&platform=desktop&clientType=modern-chat-electron&appVersion=0.0.1",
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
