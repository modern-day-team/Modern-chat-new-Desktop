use std::ffi::{c_char, CStr};

static INFO: &[u8] = b"{\"name\":\"hello-plugin\",\"version\":\"0.0.1\"}\0";

unsafe fn read_str(ptr: *const c_char) -> String {
    if ptr.is_null() {
        return String::new();
    }
    CStr::from_ptr(ptr).to_string_lossy().into_owned()
}

#[no_mangle]
pub extern "C" fn mc_plugin_init(out: *mut c_char, cap: i32) -> i32 {
    if out.is_null() || cap <= 0 {
        return -1;
    }
    let bytes = INFO;
    if bytes.len() > cap as usize {
        return -1;
    }
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out as *mut u8, bytes.len());
    }
    bytes.len() as i32
}

#[no_mangle]
pub extern "C" fn mc_plugin_invoke(
    method: *const c_char,
    args: *const c_char,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let method = unsafe { read_str(method) };
    let args = unsafe { read_str(args) };
    let result = format!(
        "{{\"ok\":true,\"method\":\"{}\",\"args\":{},\"message\":\"pong from Rust plugin\"}}",
        method,
        if args.trim().is_empty() { "{}".to_string() } else { args }
    );
    let bytes = result.as_bytes();
    if out.is_null() || bytes.len() > cap as usize {
        return -1;
    }
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out as *mut u8, bytes.len());
    }
    bytes.len() as i32
}
