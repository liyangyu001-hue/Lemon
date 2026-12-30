use lemon_protocol::ws::GuiAction;

pub fn norm_to_abs_u16(norm: u32) -> i32 {
    let clamped = norm.min(1000) as f64;
    ((clamped / 1000.0) * 65535.0).round() as i32
}

#[cfg(windows)]
pub fn capture_screen_jpeg(max_width: u32, quality: u8) -> Result<(String, u32, u32), String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use image::codecs::jpeg::JpegEncoder;
    use image::imageops::FilterType;
    use image::{DynamicImage, RgbImage};
    use std::ffi::c_void;
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        SRCCOPY,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN};

    let target_w = max_width.clamp(320, 1920);
    let q = quality.clamp(30, 95);

    unsafe {
        let width = GetSystemMetrics(SM_CXSCREEN);
        let height = GetSystemMetrics(SM_CYSCREEN);
        if width <= 0 || height <= 0 {
            return Err("Invalid screen dimensions reported by Windows".into());
        }
        let screen_dc = GetDC(std::ptr::null_mut());
        if screen_dc.is_null() {
            return Err("GetDC(null) failed".into());
        }
        let mem_dc = CreateCompatibleDC(screen_dc);
        if mem_dc.is_null() {
            ReleaseDC(std::ptr::null_mut(), screen_dc);
            return Err("CreateCompatibleDC failed".into());
        }
        let bmp = CreateCompatibleBitmap(screen_dc, width, height);
        if bmp.is_null() {
            DeleteDC(mem_dc);
            ReleaseDC(std::ptr::null_mut(), screen_dc);
            return Err("CreateCompatibleBitmap failed".into());
        }
        let old_obj = SelectObject(mem_dc, bmp);
        let blt_ok = BitBlt(mem_dc, 0, 0, width, height, screen_dc, 0, 0, SRCCOPY);

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height, // top-down DIB
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [std::mem::zeroed(); 1],
        };
        let mut bgra = vec![0u8; (width * height * 4) as usize];
        let lines = if blt_ok != 0 {
            GetDIBits(
                mem_dc,
                bmp,
                0,
                height as u32,
                bgra.as_mut_ptr() as *mut c_void,
                &mut bmi,
                DIB_RGB_COLORS,
            )
        } else {
            0
        };

        // Always release all GDI handles cleanly
        SelectObject(mem_dc, old_obj);
        DeleteObject(bmp);
        DeleteDC(mem_dc);
        ReleaseDC(std::ptr::null_mut(), screen_dc);

        if blt_ok == 0 || lines == 0 {
            return Err("BitBlt/GetDIBits screen capture failed".into());
        }

        let mut rgb = vec![0u8; (width * height * 3) as usize];
        for (src, dst) in bgra.chunks_exact(4).zip(rgb.chunks_exact_mut(3)) {
            dst[0] = src[2];
            dst[1] = src[1];
            dst[2] = src[0];
        }
        let img = RgbImage::from_raw(width as u32, height as u32, rgb)
            .ok_or_else(|| "Failed to build RGB image buffer".to_string())?;
        let mut dyn_img = DynamicImage::ImageRgb8(img);
        if (width as u32) > target_w {
            let new_h = ((height as u64 * target_w as u64) / width as u64).max(1) as u32;
            dyn_img = dyn_img.resize_exact(target_w, new_h, FilterType::Triangle);
        }
        let out_w = dyn_img.width();
        let out_h = dyn_img.height();
        let rgb_out = dyn_img.to_rgb8();
        let mut jpeg_bytes = Vec::with_capacity(64 * 1024);
        let mut encoder = JpegEncoder::new_with_quality(&mut jpeg_bytes, q);
        encoder
            .encode(
                rgb_out.as_raw(),
                out_w,
                out_h,
                image::ExtendedColorType::Rgb8,
            )
            .map_err(|e| format!("JPEG encode failed: {e}"))?;

        Ok((STANDARD.encode(&jpeg_bytes), out_w, out_h))
    }
}

#[cfg(not(windows))]
pub fn capture_screen_jpeg(_max_width: u32, _quality: u8) -> Result<(String, u32, u32), String> {
    Err("Screen capture is currently implemented for Windows hosts".into())
}

pub fn parse_vk_code(name: &str) -> Option<u16> {
    let lower = name.trim().to_ascii_lowercase();
    if lower.len() == 1 {
        let b = lower.as_bytes()[0];
        if b.is_ascii_lowercase() {
            return Some((b.to_ascii_uppercase()) as u16);
        }
        if b.is_ascii_digit() {
            return Some(b as u16);
        }
    }
    match lower.as_str() {
        "ctrl" | "control" => Some(0x11),
        "alt" => Some(0x12),
        "shift" => Some(0x10),
        "win" | "meta" | "super" => Some(0x5B),
        "enter" | "return" => Some(0x0D),
        "tab" => Some(0x09),
        "esc" | "escape" => Some(0x1B),
        "backspace" => Some(0x08),
        "del" | "delete" => Some(0x2E),
        "space" => Some(0x20),
        "left" => Some(0x25),
        "up" => Some(0x26),
        "right" => Some(0x27),
        "down" => Some(0x28),
        "home" => Some(0x24),
        "end" => Some(0x23),
        "pageup" => Some(0x21),
        "pagedown" => Some(0x22),
        "f1" => Some(0x70),
        "f2" => Some(0x71),
        "f3" => Some(0x72),
        "f4" => Some(0x73),
        "f5" => Some(0x74),
        "f6" => Some(0x75),
        "f7" => Some(0x76),
        "f8" => Some(0x77),
        "f9" => Some(0x78),
        "f10" => Some(0x79),
        "f11" => Some(0x7A),
        "f12" => Some(0x7B),
        _ => None,
    }
}

#[cfg(windows)]
pub fn execute_gui_action(action: &GuiAction) -> Result<String, String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP,
        KEYEVENTF_UNICODE, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN,
        MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE,
        MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL, MOUSEINPUT,
    };

    unsafe fn send_inputs(inputs: &[INPUT]) -> Result<(), String> {
        let sent = SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            std::mem::size_of::<INPUT>() as i32,
        );
        if sent != inputs.len() as u32 {
            return Err(format!("SendInput sent {sent}/{} events", inputs.len()));
        }
        Ok(())
    }

    fn mouse_input(dx: i32, dy: i32, mouse_data: u32, flags: u32) -> INPUT {
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx,
                    dy,
                    mouseData: mouse_data,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn key_input(wvk: u16, wscan: u16, flags: u32) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: wvk,
                    wScan: wscan,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    match action {
        GuiAction::Move { x, y } => {
            let ax = norm_to_abs_u16(*x);
            let ay = norm_to_abs_u16(*y);
            unsafe { send_inputs(&[mouse_input(ax, ay, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE)]) }?;
            Ok(format!("Moved cursor to ({x}, {y})"))
        }
        GuiAction::Click { x, y, button, double } => {
            let ax = norm_to_abs_u16(*x);
            let ay = norm_to_abs_u16(*y);
            let (down, up) = match button.as_str() {
                "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
                "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
                _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            };
            let mut seq = vec![
                mouse_input(ax, ay, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE),
                mouse_input(0, 0, 0, down),
                mouse_input(0, 0, 0, up),
            ];
            if *double {
                seq.push(mouse_input(0, 0, 0, down));
                seq.push(mouse_input(0, 0, 0, up));
            }
            unsafe { send_inputs(&seq) }?;
            Ok(format!(
                "{} {button}-clicked at ({x}, {y})",
                if *double { "Double" } else { "Single" }
            ))
        }
        GuiAction::Scroll { dx, dy } => {
            let mut seq = Vec::new();
            if *dy != 0 {
                seq.push(mouse_input(0, 0, (dy * 120) as u32, MOUSEEVENTF_WHEEL));
            }
            if *dx != 0 {
                seq.push(mouse_input(0, 0, (dx * 120) as u32, MOUSEEVENTF_HWHEEL));
            }
            if !seq.is_empty() {
                unsafe { send_inputs(&seq) }?;
            }
            Ok(format!("Scrolled (dx={dx}, dy={dy})"))
        }
        GuiAction::TypeText { text } => {
            let mut seq = Vec::new();
            for unit in text.encode_utf16() {
                seq.push(key_input(0, unit, KEYEVENTF_UNICODE));
                seq.push(key_input(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
            }
            if !seq.is_empty() {
                unsafe { send_inputs(&seq) }?;
            }
            Ok(format!("Typed {} characters", text.chars().count()))
        }
        GuiAction::KeyPress { keys } => {
            let mut vks = Vec::new();
            for k in keys {
                let vk = parse_vk_code(k).ok_or_else(|| format!("Unknown key: {k}"))?;
                vks.push(vk);
            }
            let mut seq = Vec::new();
            for &vk in &vks {
                seq.push(key_input(vk, 0, 0));
            }
            for &vk in vks.iter().rev() {
                seq.push(key_input(vk, 0, KEYEVENTF_KEYUP));
            }
            unsafe { send_inputs(&seq) }?;
            Ok(format!("Pressed {}", keys.join("+")))
        }
        GuiAction::Wait { ms } => {
            std::thread::sleep(std::time::Duration::from_millis(*ms));
            Ok(format!("Waited {ms}ms"))
        }
        GuiAction::Done { summary } => Ok(format!("Done: {summary}")),
    }
}

#[cfg(not(windows))]
pub fn execute_gui_action(_action: &GuiAction) -> Result<String, String> {
    Err("GUI execution is currently implemented for Windows hosts".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn norm_coord_and_vk_parsing() {
        assert_eq!(norm_to_abs_u16(0), 0);
        assert_eq!(norm_to_abs_u16(1000), 65535);
        assert_eq!(norm_to_abs_u16(500), 32768);
        assert_eq!(parse_vk_code("ctrl"), Some(0x11));
        assert_eq!(parse_vk_code("s"), Some(0x53));
        assert_eq!(parse_vk_code("Enter"), Some(0x0D));
        assert_eq!(parse_vk_code("f5"), Some(0x74));
    }
}
