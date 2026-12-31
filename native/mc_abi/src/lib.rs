use std::ffi::{c_char, CStr};

/// 读取 C 字符串；空指针返回空串。
pub unsafe fn c_str(ptr: *const c_char) -> String {
    if ptr.is_null() {
        return String::new();
    }
    CStr::from_ptr(ptr).to_string_lossy().into_owned()
}

/// 把结果写入调用方提供的缓冲区（UTF-8，无 NUL 结尾），返回写入字节数。
/// -1 表示缓冲区不足或参数非法。缓冲区所有权归调用方，避免跨 DLL 释放。
pub fn write_output(value: &str, out: *mut c_char, cap: i32) -> i32 {
    if out.is_null() || cap <= 0 {
        return -1;
    }
    let bytes = value.as_bytes();
    if bytes.len() > cap as usize {
        return -1;
    }
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out as *mut u8, bytes.len());
    }
    bytes.len() as i32
}
