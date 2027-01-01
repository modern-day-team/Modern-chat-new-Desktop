// 插件独立运行时：每个插件 DLL 在自己的进程中加载，通过 stdio JSON-RPC 与 plugins.dll 通信。
// 本进程只拿到插件 DLL 路径，不接收宿主 token、会话、服务器地址或任何核心数据。
use libloading::Library;
use serde_json::{json, Value};
use std::ffi::{c_char, CString};
use std::io::{self, BufRead, Write};

const OUT_CAP: i32 = 64 * 1024;

struct OutBuf {
    buf: Vec<u8>,
}

impl OutBuf {
    fn new() -> Self {
        Self { buf: vec![0u8; OUT_CAP as usize] }
    }
    fn ptr(&mut self) -> *mut c_char {
        self.buf.as_mut_ptr() as *mut c_char
    }
    fn text(&self) -> String {
        let len = self.buf.iter().position(|&b| b == 0).unwrap_or(self.buf.len());
        String::from_utf8_lossy(&self.buf[..len]).to_string()
    }
}

fn cstr(value: &str) -> CString {
    CString::new(value.replace('\0', "")).unwrap_or_else(|_| CString::new("").unwrap())
}

fn main() {
    let dll_path = match std::env::args().nth(1) {
        Some(p) if !p.is_empty() => p,
        _ => {
            println!("{}", json!({"id": 0, "ok": false, "error": "缺少插件 DLL 路径"}));
            std::process::exit(2);
        }
    };

    // 在独立进程内加载插件 DLL；崩溃只影响本进程，不影响宿主。
    let lib = unsafe { Library::new(&dll_path) };
    let lib = match lib {
        Ok(l) => l,
        Err(e) => {
            println!("{}", json!({"id": 0, "ok": false, "error": format!("加载插件 DLL 失败：{}", e)}));
            std::process::exit(3);
        }
    };

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = stdout.lock();
    let mut line = String::new();

    loop {
        line.clear();
        match stdin.lock().read_line(&mut line) {
            Ok(0) => break, // 宿主关闭管道
            Ok(_) => {}
            Err(_) => break,
        }
        let req: Value = match serde_json::from_str(line.trim()) {
            Ok(v) => v,
            Err(e) => {
                let _ = writeln!(out, "{}", json!({"id": 0, "ok": false, "error": format!("RPC 请求解析失败：{}", e)}));
                let _ = out.flush();
                continue;
            }
        };
        let id = req.get("id").and_then(Value::as_u64).unwrap_or(0);
        let method = req.get("method").and_then(Value::as_str).unwrap_or("");
        let params = req.get("params").cloned().unwrap_or(Value::Null);

        let response = match method {
            "shutdown" => {
                let _ = writeln!(out, "{}", json!({"id": id, "ok": true, "result": "{}"}));
                let _ = out.flush();
                break;
            }
            "init" => unsafe {
                type InitFn = unsafe extern "C" fn(*mut c_char, i32) -> i32;
                match lib.get::<InitFn>(b"mc_plugin_init\0") {
                    Ok(f) => {
                        let mut buf = OutBuf::new();
                        let code = f(buf.ptr(), OUT_CAP);
                        if code < 0 {
                            json!({"id": id, "ok": false, "error": buf.text()})
                        } else {
                            json!({"id": id, "ok": true, "result": buf.text()})
                        }
                    }
                    Err(e) => json!({"id": id, "ok": false, "error": format!("缺少 mc_plugin_init：{}", e)}),
                }
            },
            "invoke" => unsafe {
                type InvokeFn = unsafe extern "C" fn(*const c_char, *const c_char, *mut c_char, i32) -> i32;
                let m = params.get("method").and_then(Value::as_str).unwrap_or("");
                let a = params.get("args").and_then(Value::as_str).unwrap_or("{}");
                match lib.get::<InvokeFn>(b"mc_plugin_invoke\0") {
                    Ok(f) => {
                        let m = cstr(m);
                        let a = cstr(a);
                        let mut buf = OutBuf::new();
                        f(m.as_ptr(), a.as_ptr(), buf.ptr(), OUT_CAP);
                        json!({"id": id, "ok": true, "result": buf.text()})
                    }
                    Err(e) => json!({"id": id, "ok": false, "error": format!("缺少 mc_plugin_invoke：{}", e)}),
                }
            },
            "render_vars" => unsafe {
                type VarsFn = unsafe extern "C" fn(*const c_char, *mut c_char, i32) -> i32;
                let requested = params.get("requested").and_then(Value::as_str).unwrap_or("[]");
                match lib.get::<VarsFn>(b"mc_plugin_render_vars\0") {
                    Ok(f) => {
                        let req = cstr(requested);
                        let mut buf = OutBuf::new();
                        let code = f(req.as_ptr(), buf.ptr(), OUT_CAP);
                        if code < 0 {
                            json!({"id": id, "ok": true, "result": "{}"})
                        } else {
                            json!({"id": id, "ok": true, "result": buf.text()})
                        }
                    }
                    Err(_) => json!({"id": id, "ok": true, "result": "{}"}),
                }
            },
            _ => json!({"id": id, "ok": false, "error": format!("未知 RPC 方法：{}", method)}),
        };

        let _ = writeln!(out, "{}", response);
        let _ = out.flush();
    }
}
