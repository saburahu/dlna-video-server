# HDR runtime — v0.6.1-rc.3

## One FFmpeg installation

Private includes the validated Windows x64 FFmpeg 8.1.2 full build. Clean Setup requires no separate HDR FFmpeg path. Public does not redistribute FFmpeg: download the official Gyan 8.1.2 full static build, and select its bin directory containing ffmpeg.exe and ffprobe.exe in the existing Setup flow. Essentials does not include libplacebo and is insufficient for HDR. Public may still use supported essentials builds for SDR; the dashboard explains unavailable HDR.

HDR and normal AVC/AAC use the same executable. Startup probes Vulkan Video HEVC Main 10 decoding, P010, direct libplacebo rendering and libx264. A successful probe selects single-process Vulkan with Lanczos within the validated input size. The existing AMF recipe remains available on compatible hosts. The two-process NUT route remains a compatibility path and may underrun on long PQ streams. A Vulkan-capable GPU and working Vulkan driver are required. GPU capability is checked at packaged startup, and the dashboard shows readiness, errors and the remedy. No automatic unvalidated CPU colour fallback is used.

The validated full archive is https://github.com/GyanD/codexffmpeg/releases/download/8.1.2/ffmpeg-8.1.2-full_build.zip (SHA-256 b8cdefab5f50590a076c27c2b56b0294a0e6154faded28ba1ba05ebc4f801f57). Build/source and executable hashes are recorded in runtime-lock.json / hdr-runtime-lock.json and the package manifest. Gyan static builds are GPLv3; the Private package retains the actual build license and notices. No nonfree build is accepted.

## Existing settings and diagnostics

Old hdrFfmpegPath and PT3_HDR_FFMPEG values are ignored by packaged playback, including valid old 7.1.1 paths and nonexistent paths. The normal FFmpeg selection is authoritative. No old colour path has to be copied during an upgrade. Do not edit DB/cache or clear the catalogue to enable HDR. Public should select the single 8.1.2 full directory again if its external path was not carried to the new installation.

Diagnose.cmd reports HDR readiness. The browser dashboard displays the same startup result. Restart after changing the normal external FFmpeg installation or GPU driver. control.mjs hdr checks the unified runtime; it no longer selects an independent colour executable. An explicit --file must match the already selected normal FFmpeg.

## Update and rollback

Stop the old server and preserve its complete launcher.json, original ZIP and data backup. Extract the new ZIP into another directory, then use the existing offline import/Setup flow with a local data directory. Preserve UDN only when replacing the old server; never run two copies with the same UDN/port. Public uses its normal external FFmpeg Setup selection. Confirm the dashboard HDR readiness before playback. For rollback stop the candidate and use the older ZIP with its saved launcher configuration and pre-update state backup. Keep the newer state separately for diagnosis. Original media is never copied into the state backup.

HLG-compatible Dolby Vision Profile 8 base-layer processing continues without RPU or dynamic peak detection. Eligible HDR10/PQ HEVC Main 10 uses its PQ signal; other Dolby Vision profiles and unsupported HDR signals remain outside the admitted scope. Existing 59.94p compatibility settings and unresolved DBR rapid-skip limitation remain unchanged.

The compatibility colour worker uses FFmpeg automatic hardware decoding where available and normalizes P010 storage to planar 10-bit before audit. Direct Vulkan keeps the decoded hardware frames through Lanczos and tone mapping, then hands 8-bit SDR to the software encoder. The startup probe independently checks P010. Runtime video sequence, dimensions, HDR colour and output clocks are still audited. High-resolution/high-fps real-time performance may require a working HEVC Main10 hardware decoder as well as Vulkan. A Vulkan-capable GPU alone is not a performance guarantee.

## Vulkan loader failure on Windows

Run the checks as the same Windows user and with the same launch environment used for the server. Inspect the active display driver with `Get-CimInstance Win32_VideoController`. A vendor INF in DriverStore shows a staged package. The active adapter and its status must be checked separately. Confirm that the active driver is the correct vendor driver for the GPU and Windows version.

- Check `%SystemRoot%\System32\vulkan-1.dll` for 64-bit FFmpeg. Verify that the loader and its dependencies can be opened. Inspect 64-bit Vulkan driver registrations under `HKLM\SOFTWARE\Khronos\Vulkan\Drivers` and the active display driver's registrations. Compare process overrides such as `VK_DRIVER_FILES` and `VK_ICD_FILENAMES` with the launcher environment.
- Compare the selected FFmpeg executable against the documented version and SHA-256. Use the existing loader, ICD and GPU as a matched driver installation. Repair or install the vendor graphics package if driver or loader files are missing. A suitable integrated GPU can provide this capability.
- After an approved driver repair and any required restart, use Diagnose.cmd and check HDR readiness on the dashboard. A loader or device initialization failure requires attention before testing HDR playback. Then test an ordinary 29.97p HDR source and a 59.94p HDR source at their established outputs. Record startup time, sustained lead, underruns, TimeSeek, audio sync and natural EOF.

When the portable startup check reports that HDR is unavailable, the common AVC catalog withholds resources that require HDR conversion. SDR resources keep their normal path. A cached request is rejected before starting the HDR worker, with an HDR host diagnostic. Standalone development launches without a startup result retain their existing explicit runtime checks.

### Read-only Windows checks

From 64-bit PowerShell on the server, under the account and session used to launch the portable installation, move to the installed package directory. Compare the account and session with those of the running server. Environment variables shown by PowerShell apply to that shell, so use the same task or launcher context if the server has its own environment. The running server's startup report remains the evidence for its original environment.

```powershell
whoami
Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, OSArchitecture
Get-CimInstance Win32_VideoController |
  Select-Object Name, Status, ConfigManagerErrorCode, PNPDeviceID, DriverVersion
Get-PnpDevice -Class Display -PresentOnly |
  Select-Object FriendlyName, Status, InstanceId
Get-CimInstance Win32_PnPSignedDriver -Filter "DeviceClass='DISPLAY'" |
  Select-Object DeviceName, DeviceID, DriverProviderName, DriverVersion, InfName, IsSigned
Get-Item -LiteralPath "$env:SystemRoot\System32\vulkan-1.dll" |
  Select-Object FullName, @{Name='Version';Expression={$_.VersionInfo.FileVersion}}
reg.exe query "HKLM\SOFTWARE\Khronos\Vulkan\Drivers" /reg:64
Get-ChildItem Env: | Where-Object Name -Match '^VK_'
Get-FileHash -Algorithm SHA256 -LiteralPath '.\runtime\ffmpeg.exe'
.\Diagnose.cmd
```

Match the present AMD Radeon device to the signed driver by device ID. Microsoft Basic Display Adapter or a device error calls for checking the graphics driver. A missing legacy Khronos registry key can coexist with a valid Plug and Play registration. To see which manifest and library are actually picked up, run this probe with the same bundled executable. The loader debug override is scoped to the shell and restored afterward.

```powershell
$saved = $env:VK_LOADER_DEBUG
try {
  $env:VK_LOADER_DEBUG = 'error,warn,driver'
  & .\runtime\ffmpeg.exe -hide_banner -v verbose -init_hw_device 'vulkan=hdr:0' `
    -filter_hw_device hdr -f lavfi -i 'color=s=64x64:r=1:d=1' `
    -vf 'libplacebo=w=64:h=64:format=yuv420p:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:tonemapping=bt.2446a:gamut_mode=perceptual:peak_detect=0:apply_dolbyvision=0:contrast_recovery=0' `
    -frames:v 1 -f null -
  "FFmpeg exit: $LASTEXITCODE"
} finally {
  $env:VK_LOADER_DEBUG = $saved
}
```

The probe uses generated frames and writes no media. Check that the selected device is the intended AMD Radeon and that the one-frame filter completes. If necessary, repair the graphics driver using AMD's Ryzen 5 5600G driver package for the installed Windows version or the supported OEM package. Use a normal install first to retain rollback options. Schedule the install and any required restart separately from these checks.

After repair, compare the new startup report and Browse results using the existing catalogue. HDR readiness is set at process startup. On a build with host-aware admission, the same catalogue entry can acquire its media resource after restart without clearing metadata. Development verification accepts `"hdrRecovery":true` for an HDR case with existing `cache` metadata in `tools/library-http-audit.mjs`. It injects a failed readiness result followed by a ready result in two isolated launches, checks the same item and metadata, and exercises actual HTTP and decoding. This checks recovery of catalogue admission. Physical GPU and throughput checks use the actual driver and startup probe.

## HDR acceleration

On Windows, the launcher performs a bounded synthetic check at startup. Hosts with working Vulkan HEVC hardware decoding keep the established HDR pipeline. When that hardware decode is unavailable and the startup probe confirms AMF HEVC decoding, 1080p P010 scaling and libplacebo conversion, the common 59.94p CFR path can use one FFmpeg process with bilinear sampling and libx264. The accelerated scope is progressive 3840×2160, unrotated 16:9 HEVC Main 10 with eligible HLG or PQ signalling. Rotated, other aspect ratios, lower-rate and mixed-cadence sources use the established path where eligible. The selected acceleration is reported in the startup diagnostic and per-stream log.

A failed acceleration probe keeps the established HDR path available if Vulkan colour conversion works. A failure while initializing an accelerated request is logged and follows standard JIT error handling. The recipe does not auto-switch to 29.97p. Startup checks verify capabilities. Sustained performance still depends on input complexity and concurrent load.
