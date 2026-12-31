use mc_abi::{c_str, write_output};
use serde_json::{json, Map, Value};
use std::ffi::c_char;
use std::sync::Mutex;

const VERSION: &[u8] = b"0.0.1\0";
const DEFAULT_API_BASE: &str = "https://newchat.modern-chat.top/api";
const DEFAULT_TIMEOUT: i32 = 15;

static PREFERENCES: Mutex<Option<Map<String, Value>>> = Mutex::new(None);

#[no_mangle]
pub extern "C" fn setting_version() -> *const c_char {
    VERSION.as_ptr() as *const c_char
}

#[no_mangle]
pub extern "C" fn setting_api_base(out: *mut c_char, cap: i32) -> i32 {
    let base = PREFERENCES
        .lock()
        .ok()
        .and_then(|g| g.as_ref().and_then(|m| m.get("apiBase")).and_then(|v| v.as_str()).map(|s| s.to_string()))
        .unwrap_or_else(|| DEFAULT_API_BASE.to_string());
    unsafe { write_output(&base, out, cap) }
}

#[no_mangle]
pub extern "C" fn setting_timeout() -> i32 {
    PREFERENCES
        .lock()
        .ok()
        .and_then(|g| g.as_ref().and_then(|m| m.get("timeout")).and_then(|v| v.as_i64()))
        .map(|v| v as i32)
        .unwrap_or(DEFAULT_TIMEOUT)
}

/// 返回客户端标识请求头 JSON。
#[no_mangle]
pub extern "C" fn setting_client_headers(out: *mut c_char, cap: i32) -> i32 {
    let headers = json!({
        "X-Client-Platform": "desktop",
        "X-Client-Type": "modern-chat-electron",
        "X-Client-Version": "0.0.1"
    });
    unsafe { write_output(&headers.to_string(), out, cap) }
}

/// 导入用户设置 JSON（覆盖偏好表）。
#[no_mangle]
pub extern "C" fn setting_import(json_str: *const c_char) -> i32 {
    let text = unsafe { c_str(json_str) };
    if text.trim().is_empty() {
        return match PREFERENCES.lock() {
            Ok(mut g) => { *g = None; 0 }
            Err(_) => -1,
        };
    }
    match serde_json::from_str::<Value>(&text) {
        Ok(Value::Object(map)) => match PREFERENCES.lock() {
            Ok(mut g) => { *g = Some(map); 0 }
            Err(_) => -1,
        },
        _ => -1,
    }
}

/// 导出用户设置 JSON；未设置时输出 "{}"。
#[no_mangle]
pub extern "C" fn setting_export(out: *mut c_char, cap: i32) -> i32 {
    let value = PREFERENCES
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|m| Value::Object(m.clone())))
        .unwrap_or_else(|| json!({}));
    unsafe { write_output(&value.to_string(), out, cap) }
}

/// 读取单个偏好项，不存在时输出 "null"。
#[no_mangle]
pub extern "C" fn setting_get(key: *const c_char, out: *mut c_char, cap: i32) -> i32 {
    let key = unsafe { c_str(key) };
    let value = PREFERENCES
        .lock()
        .ok()
        .and_then(|g| g.as_ref().and_then(|m| m.get(&key).cloned()))
        .unwrap_or(Value::Null);
    unsafe { write_output(&value.to_string(), out, cap) }
}

/// 设置单个偏好项。
#[no_mangle]
pub extern "C" fn setting_set(key: *const c_char, value_json: *const c_char) -> i32 {
    let key = unsafe { c_str(key) };
    let value_text = unsafe { c_str(value_json) };
    let value: Value = match serde_json::from_str(&value_text) {
        Ok(v) => v,
        Err(_) => return -1,
    };
    match PREFERENCES.lock() {
        Ok(mut guard) => {
            let map = guard.get_or_insert_with(Map::new);
            map.insert(key, value);
            0
        }
        Err(_) => -1,
    }
}
