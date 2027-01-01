use mc_abi::{c_str, write_output};
use serde_json::{json, Value};
use std::ffi::c_char;
use std::sync::atomic::{AtomicBool, Ordering};

static VERSION: &[u8] = b"0.1.0\0";
static INITIALIZED: AtomicBool = AtomicBool::new(false);

#[no_mangle]
pub extern "C" fn core_version() -> *const c_char {
    VERSION.as_ptr() as *const c_char
}

#[no_mangle]
pub extern "C" fn core_init() -> i32 {
    INITIALIZED.store(true, Ordering::SeqCst);
    0
}

#[no_mangle]
pub extern "C" fn core_shutdown() {
    INITIALIZED.store(false, Ordering::SeqCst);
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{:02X}", byte)),
        }
    }
    out
}

/// 拼接请求 URL 与查询参数，输出完整 URL。
#[no_mangle]
pub extern "C" fn core_build_url(
    base: *const c_char,
    path: *const c_char,
    query_json: *const c_char,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let base = unsafe { c_str(base) };
    let path = unsafe { c_str(path) };
    let query = unsafe { c_str(query_json) };
    let mut url = format!("{}{}", base.trim_end_matches('/'), path);

    if !query.trim().is_empty() {
        if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&query) {
            let mut parts: Vec<String> = Vec::new();
            for (key, value) in map {
                let str_val = match value {
                    Value::Null => continue,
                    Value::String(s) => s,
                    other => other.to_string(),
                };
                if str_val.is_empty() {
                    continue;
                }
                parts.push(format!(
                    "{}={}",
                    percent_encode(&key),
                    percent_encode(&str_val)
                ));
            }
            if !parts.is_empty() {
                url.push('?');
                url.push_str(&parts.join("&"));
            }
        }
    }
    unsafe { write_output(&url, out, cap) }
}

fn parse_body(text: &str) -> Value {
    if text.is_empty() {
        return Value::Null;
    }
    serde_json::from_str(text).unwrap_or_else(|_| Value::String(text.to_string()))
}

/// 把网络层原始结果归一为统一的 API 响应 JSON。
#[no_mangle]
pub extern "C" fn core_normalize_response(
    ok: i32,
    status: u16,
    body: *const c_char,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let text = unsafe { c_str(body) };
    let ok = ok != 0;
    let data = parse_body(&text);
    let error = if ok {
        None
    } else {
        Some(
            data.get("error")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("请求失败（{}）", status)),
        )
    };
    let mut obj = json!({ "ok": ok, "status": status, "data": data });
    if let Some(err) = error {
        obj["error"] = Value::String(err);
    }
    unsafe { write_output(&obj.to_string(), out, cap) }
}

/// 校验并规范化会话数据；空串 / null 统一输出 "null"。
#[no_mangle]
pub extern "C" fn core_normalize_session(
    raw: *const c_char,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let text = unsafe { c_str(raw) };
    let value = if text.trim().is_empty() {
        Value::Null
    } else {
        serde_json::from_str::<Value>(&text)
            .ok()
            .filter(|v| v.get("token").and_then(|t| t.as_str()).is_some())
            .unwrap_or(Value::Null)
    };
    unsafe { write_output(&value.to_string(), out, cap) }
}
