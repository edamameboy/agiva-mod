use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int, c_void};
use std::ptr;
use std::sync::OnceLock;

use windows_sys::Win32::Foundation::HMODULE;
use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};

use crate::logger;

pub type Il2CppDomain = *mut c_void;
pub type Il2CppAssembly = *mut c_void;
pub type Il2CppImage = *mut c_void;
pub type Il2CppClass = *mut c_void;
pub type Il2CppMethodInfo = *mut c_void;
pub type Il2CppFieldInfo = *mut c_void;
pub type Il2CppObject = *mut c_void;
pub type Il2CppString = *mut c_void;
pub type Il2CppArray = *mut c_void;
pub type Il2CppType = *mut c_void;
pub type Il2CppException = *mut c_void;
pub type Il2CppThread = *mut c_void;

#[repr(C)]
#[derive(Copy, Clone, Debug, Default)]
pub struct Vec2 {
    pub x: f32,
    pub y: f32,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub struct Vec2Int {
    pub x: i32,
    pub y: i32,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Default)]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Default)]
pub struct Vec4 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub w: f32,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Default)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Default)]
pub struct Quat {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub w: f32,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Default)]
pub struct Color {
    pub r: f32,
    pub g: f32,
    pub b: f32,
    pub a: f32,
}

pub struct Il2CppApi {
    pub game_assembly_base: usize,
    pub domain_get: unsafe extern "C" fn() -> Il2CppDomain,
    pub domain_get_assemblies: unsafe extern "C" fn(Il2CppDomain, *mut usize) -> *const Il2CppAssembly,
    pub assembly_get_image: unsafe extern "C" fn(Il2CppAssembly) -> Il2CppImage,
    pub image_get_name: unsafe extern "C" fn(Il2CppImage) -> *const c_char,
    pub class_from_name: unsafe extern "C" fn(Il2CppImage, *const c_char, *const c_char) -> Il2CppClass,
    pub class_get_method_from_name: unsafe extern "C" fn(Il2CppClass, *const c_char, c_int) -> Il2CppMethodInfo,
    pub class_get_methods: unsafe extern "C" fn(Il2CppClass, *mut *mut c_void) -> Il2CppMethodInfo,
    pub method_get_name: unsafe extern "C" fn(Il2CppMethodInfo) -> *const c_char,
    pub method_get_param_count: unsafe extern "C" fn(Il2CppMethodInfo) -> u32,
    pub method_get_param: unsafe extern "C" fn(Il2CppMethodInfo, u32) -> Il2CppType,
    pub type_get_name: unsafe extern "C" fn(Il2CppType) -> *const c_char,
    pub class_get_field_from_name: unsafe extern "C" fn(Il2CppClass, *const c_char) -> Il2CppFieldInfo,
    pub field_get_value: unsafe extern "C" fn(Il2CppObject, Il2CppFieldInfo, *mut c_void),
    pub field_set_value: unsafe extern "C" fn(Il2CppObject, Il2CppFieldInfo, *mut c_void),
    pub field_static_get_value: unsafe extern "C" fn(Il2CppFieldInfo, *mut c_void),
    pub field_get_offset: unsafe extern "C" fn(Il2CppFieldInfo) -> usize,
    pub runtime_invoke: unsafe extern "C" fn(Il2CppMethodInfo, *mut c_void, *mut *mut c_void, *mut Il2CppException) -> Il2CppObject,
    pub object_new: unsafe extern "C" fn(Il2CppClass) -> Il2CppObject,
    pub object_unbox: unsafe extern "C" fn(Il2CppObject) -> *mut c_void,
    pub string_new: unsafe extern "C" fn(*const c_char) -> Il2CppString,
    pub thread_attach: unsafe extern "C" fn(Il2CppDomain) -> Il2CppThread,
    pub class_get_type: unsafe extern "C" fn(Il2CppClass) -> Il2CppType,
    pub type_get_object: unsafe extern "C" fn(Il2CppType) -> Il2CppObject,
    pub array_new: unsafe extern "C" fn(Il2CppClass, usize) -> Il2CppArray,
    pub array_length: unsafe extern "C" fn(Il2CppArray) -> u32,
    pub gchandle_new: unsafe extern "C" fn(Il2CppObject, bool) -> usize,
    pub gchandle_free: unsafe extern "C" fn(usize),
    pub gchandle_get_target: unsafe extern "C" fn(usize) -> Il2CppObject,
    pub value_box: unsafe extern "C" fn(Il2CppClass, *mut c_void) -> Il2CppObject,
    pub runtime_class_init: unsafe extern "C" fn(Il2CppClass),
    pub object_get_class: Option<unsafe extern "C" fn(Il2CppObject) -> Il2CppClass>,
}

static API: OnceLock<Il2CppApi> = OnceLock::new();

unsafe fn resolve<T>(module: HMODULE, name: &[u8]) -> Result<T, String> {
    let p = GetProcAddress(module, name.as_ptr());
    if p.is_none() {
        return Err(format!(
            "Missing GameAssembly export: {}",
            String::from_utf8_lossy(&name[..name.len() - 1])
        ));
    }
    Ok(std::mem::transmute_copy(&p))
}

pub unsafe fn init_api() -> Result<&'static Il2CppApi, String> {
    if let Some(api) = API.get() {
        return Ok(api);
    }
    let ga = GetModuleHandleA(b"GameAssembly.dll\0".as_ptr());
    if ga.is_null() {
        return Err("GameAssembly.dll not loaded yet".to_string());
    }
    let obj_get_class = GetProcAddress(ga, b"il2cpp_object_get_class\0".as_ptr())
        .map(|p| std::mem::transmute_copy(&p));

    let api = Il2CppApi {
        game_assembly_base: ga as usize,
        domain_get: resolve(ga, b"il2cpp_domain_get\0")?,
        domain_get_assemblies: resolve(ga, b"il2cpp_domain_get_assemblies\0")?,
        assembly_get_image: resolve(ga, b"il2cpp_assembly_get_image\0")?,
        image_get_name: resolve(ga, b"il2cpp_image_get_name\0")?,
        class_from_name: resolve(ga, b"il2cpp_class_from_name\0")?,
        class_get_method_from_name: resolve(ga, b"il2cpp_class_get_method_from_name\0")?,
        class_get_methods: resolve(ga, b"il2cpp_class_get_methods\0")?,
        method_get_name: resolve(ga, b"il2cpp_method_get_name\0")?,
        method_get_param_count: resolve(ga, b"il2cpp_method_get_param_count\0")?,
        method_get_param: resolve(ga, b"il2cpp_method_get_param\0")?,
        type_get_name: resolve(ga, b"il2cpp_type_get_name\0")?,
        class_get_field_from_name: resolve(ga, b"il2cpp_class_get_field_from_name\0")?,
        field_get_value: resolve(ga, b"il2cpp_field_get_value\0")?,
        field_set_value: resolve(ga, b"il2cpp_field_set_value\0")?,
        field_static_get_value: resolve(ga, b"il2cpp_field_static_get_value\0")?,
        field_get_offset: resolve(ga, b"il2cpp_field_get_offset\0")?,
        runtime_invoke: resolve(ga, b"il2cpp_runtime_invoke\0")?,
        object_new: resolve(ga, b"il2cpp_object_new\0")?,
        object_unbox: resolve(ga, b"il2cpp_object_unbox\0")?,
        string_new: resolve(ga, b"il2cpp_string_new\0")?,
        thread_attach: resolve(ga, b"il2cpp_thread_attach\0")?,
        class_get_type: resolve(ga, b"il2cpp_class_get_type\0")?,
        type_get_object: resolve(ga, b"il2cpp_type_get_object\0")?,
        array_new: resolve(ga, b"il2cpp_array_new\0")?,
        array_length: resolve(ga, b"il2cpp_array_length\0")?,
        gchandle_new: resolve(ga, b"il2cpp_gchandle_new\0")?,
        gchandle_free: resolve(ga, b"il2cpp_gchandle_free\0")?,
        gchandle_get_target: resolve(ga, b"il2cpp_gchandle_get_target\0")?,
        value_box: resolve(ga, b"il2cpp_value_box\0")?,
        runtime_class_init: resolve(ga, b"il2cpp_runtime_class_init\0")?,
        object_get_class: obj_get_class,
    };
    let _ = API.set(api);
    Ok(API.get().unwrap())
}

pub fn api() -> Option<&'static Il2CppApi> {
    API.get()
}

pub unsafe fn attach_current_thread() {
    if let Some(a) = api() {
        let dom = (a.domain_get)();
        if !dom.is_null() {
            (a.thread_attach)(dom);
        }
    }
}

pub unsafe fn find_image(name_or_suffix: &str) -> Il2CppImage {
    let Some(a) = api() else { return ptr::null_mut(); };
    let dom = (a.domain_get)();
    if dom.is_null() {
        return ptr::null_mut();
    }
    let mut count: usize = 0;
    let assemblies = (a.domain_get_assemblies)(dom, &mut count);
    if assemblies.is_null() {
        return ptr::null_mut();
    }
    let slice = std::slice::from_raw_parts(assemblies, count);
    for &asm in slice {
        let img = (a.assembly_get_image)(asm);
        if img.is_null() {
            continue;
        }
        let cname = (a.image_get_name)(img);
        if cname.is_null() {
            continue;
        }
        let s = CStr::from_ptr(cname).to_string_lossy();
        if s.eq_ignore_ascii_case(name_or_suffix) || s.ends_with(name_or_suffix) {
            return img;
        }
    }
    ptr::null_mut()
}

pub unsafe fn find_class(image: Il2CppImage, ns: &str, name: &str) -> Il2CppClass {
    let Some(a) = api() else { return ptr::null_mut(); };
    if image.is_null() {
        return ptr::null_mut();
    }
    let c_ns = CString::new(ns).unwrap_or_default();
    let c_name = CString::new(name).unwrap_or_default();
    (a.class_from_name)(image, c_ns.as_ptr(), c_name.as_ptr())
}

pub unsafe fn find_method(klass: Il2CppClass, name: &str, param_count: i32) -> Il2CppMethodInfo {
    let Some(a) = api() else { return ptr::null_mut(); };
    if klass.is_null() {
        return ptr::null_mut();
    }
    let c_name = CString::new(name).unwrap_or_default();
    (a.class_get_method_from_name)(klass, c_name.as_ptr(), param_count)
}

pub unsafe fn find_method_sig(
    klass: Il2CppClass,
    name: &str,
    param_substrs: &[&str],
) -> Il2CppMethodInfo {
    let Some(a) = api() else { return ptr::null_mut(); };
    if klass.is_null() {
        return ptr::null_mut();
    }
    let mut iter: *mut c_void = ptr::null_mut();
    loop {
        let m = (a.class_get_methods)(klass, &mut iter);
        if m.is_null() {
            break;
        }
        let mname = CStr::from_ptr((a.method_get_name)(m)).to_string_lossy();
        if mname != name {
            continue;
        }
        let pcnt = (a.method_get_param_count)(m) as usize;
        if pcnt != param_substrs.len() {
            continue;
        }
        let mut matched = true;
        for (i, want) in param_substrs.iter().enumerate() {
            if want.is_empty() {
                continue;
            }
            let ptype = (a.method_get_param)(m, i as u32);
            let tname = if !ptype.is_null() {
                let p = (a.type_get_name)(ptype);
                if p.is_null() {
                    String::new()
                } else {
                    CStr::from_ptr(p).to_string_lossy().into_owned()
                }
            } else {
                String::new()
            };
            if !tname.contains(want) {
                matched = false;
                break;
            }
        }
        if matched {
            return m;
        }
    }
    ptr::null_mut()
}

pub unsafe fn describe_methods(klass: Il2CppClass, filter_name: &str) {
    let Some(a) = api() else { return; };
    if klass.is_null() {
        return;
    }
    let mut iter: *mut c_void = ptr::null_mut();
    loop {
        let m = (a.class_get_methods)(klass, &mut iter);
        if m.is_null() {
            break;
        }
        let mname = CStr::from_ptr((a.method_get_name)(m)).to_string_lossy();
        if !filter_name.is_empty() && mname != filter_name {
            continue;
        }
        let pcnt = (a.method_get_param_count)(m);
        let mut ptypes = Vec::new();
        for i in 0..pcnt {
            let pt = (a.method_get_param)(m, i);
            let tn = if !pt.is_null() {
                CStr::from_ptr((a.type_get_name)(pt)).to_string_lossy().into_owned()
            } else {
                "?".to_string()
            };
            ptypes.push(tn);
        }
        logger::info(&format!("  sig: {}({})", mname, ptypes.join(", ")));
    }
}

pub unsafe fn invoke(
    method: Il2CppMethodInfo,
    obj: Il2CppObject,
    args: &mut [*mut c_void],
    label: &str,
) -> Option<Il2CppObject> {
    let a = api()?;
    if method.is_null() {
        return None;
    }
    let mut exc: Il2CppException = ptr::null_mut();
    let params_ptr = if args.is_empty() {
        ptr::null_mut()
    } else {
        args.as_mut_ptr()
    };
    let res = (a.runtime_invoke)(method, obj, params_ptr, &mut exc);
    if !exc.is_null() {
        logger::warn(&format!("IL2CPP exception in {label}"));
        return None;
    }
    Some(res)
}

pub unsafe fn new_string(s: &str) -> Il2CppString {
    let Some(a) = api() else { return ptr::null_mut(); };
    let c = CString::new(s).unwrap_or_else(|_| CString::new("").unwrap());
    (a.string_new)(c.as_ptr())
}

pub unsafe fn unbox<T: Copy>(obj: Il2CppObject) -> Option<T> {
    let a = api()?;
    if obj.is_null() {
        return None;
    }
    let p = (a.object_unbox)(obj) as *const T;
    if p.is_null() {
        None
    } else {
        Some(*p)
    }
}

pub unsafe fn get_type_object(klass: Il2CppClass) -> Il2CppObject {
    let Some(a) = api() else { return ptr::null_mut(); };
    if klass.is_null() {
        return ptr::null_mut();
    }
    let ty = (a.class_get_type)(klass);
    if ty.is_null() {
        return ptr::null_mut();
    }
    (a.type_get_object)(ty)
}

pub unsafe fn get_field_ptr(obj: Il2CppObject, field_name: &str) -> Il2CppObject {
    let Some(a) = api() else { return ptr::null_mut(); };
    if obj.is_null() {
        return ptr::null_mut();
    }
    let Some(get_cls) = a.object_get_class else {
        return ptr::null_mut();
    };
    let klass = get_cls(obj);
    if klass.is_null() {
        return ptr::null_mut();
    }
    let c_name = CString::new(field_name).unwrap_or_default();
    let fld = (a.class_get_field_from_name)(klass, c_name.as_ptr());
    if fld.is_null() {
        return ptr::null_mut();
    }
    let mut out: Il2CppObject = ptr::null_mut();
    (a.field_get_value)(obj, fld, (&mut out as *mut Il2CppObject).cast());
    out
}

pub unsafe fn get_field_val<T: Copy>(obj: Il2CppObject, field_name: &str) -> Option<T> {
    let a = api()?;
    if obj.is_null() {
        return None;
    }
    let get_cls = a.object_get_class?;
    let klass = get_cls(obj);
    if klass.is_null() {
        return None;
    }
    let c_name = CString::new(field_name).ok()?;
    let fld = (a.class_get_field_from_name)(klass, c_name.as_ptr());
    if fld.is_null() {
        return None;
    }
    let mut out = std::mem::MaybeUninit::<T>::zeroed();
    (a.field_get_value)(obj, fld, out.as_mut_ptr().cast());
    Some(out.assume_init())
}

pub unsafe fn set_field_val<T>(obj: Il2CppObject, field_name: &str, mut val: T) -> bool {
    let Some(a) = api() else { return false; };
    if obj.is_null() {
        return false;
    }
    let Some(get_cls) = a.object_get_class else {
        return false;
    };
    let klass = get_cls(obj);
    if klass.is_null() {
        return false;
    }
    let Ok(c_name) = CString::new(field_name) else {
        return false;
    };
    let fld = (a.class_get_field_from_name)(klass, c_name.as_ptr());
    if fld.is_null() {
        return false;
    }
    (a.field_set_value)(obj, fld, (&mut val as *mut T).cast());
    true
}

pub unsafe fn make_gchandle(obj: Il2CppObject) -> usize {
    if obj.is_null() {
        return 0;
    }
    let Some(a) = api() else { return 0; };
    (a.gchandle_new)(obj, false)
}

pub unsafe fn read_string(s: Il2CppObject) -> String {
    if s.is_null() {
        return String::new();
    }
    let len = ptr::read_unaligned((s as *const u8).add(16) as *const i32);
    if len <= 0 || len > 1024 {
        return String::new();
    }
    let utf16 = std::slice::from_raw_parts((s as *const u8).add(20) as *const u16, len as usize);
    String::from_utf16_lossy(utf16)
}

pub unsafe fn is_unity_alive(obj: Il2CppObject) -> bool {
    if obj.is_null() {
        return false;
    }
    // Check UnityEngine.Object.op_Implicit if cached, fallback non-null
    static OP_IMPLICIT: OnceLock<usize> = OnceLock::new();
    let m_ptr = *OP_IMPLICIT.get_or_init(|| {
        let core = find_image("UnityEngine.CoreModule.dll");
        let obj_cls = find_class(core, "UnityEngine", "Object");
        find_method(obj_cls, "op_Implicit", 1) as usize
    });
    if m_ptr == 0 {
        return true;
    }
    let m = m_ptr as Il2CppMethodInfo;
    let mut args = [obj as *mut c_void];
    if let Some(res) = invoke(m, ptr::null_mut(), &mut args, "Object.op_Implicit") {
        if let Some(v) = unbox::<u8>(res) {
            return v != 0;
        }
    }
    true
}
