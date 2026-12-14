import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { screen, type Display, type Size } from 'electron'

const execute = promisify(execFile)

// The helper receives only integer dimensions and coordinates. Write JPEG bytes
// directly to stdout so the screenshot never needs a temporary file.
const captureScript = `& {
  param([int]$x, [int]$y, [int]$w, [int]$h, [int]$tw, [int]$th)
  $ErrorActionPreference = 'Stop'
  Add-Type -AssemblyName System.Drawing
  Add-Type -Name Dpi -Namespace Capture -MemberDefinition '
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern System.IntPtr SetThreadDpiAwarenessContext(System.IntPtr context);'
  $previous = [Capture.Dpi]::SetThreadDpiAwarenessContext([IntPtr](-4))
  if ($previous -eq [IntPtr]::Zero) { throw 'DPI awareness unavailable' }
  try {
    $frame = [Drawing.Bitmap]::new($w, $h)
    $graphics = [Drawing.Graphics]::FromImage($frame)
    $graphics.CopyFromScreen($x, $y, 0, 0, $frame.Size)
    $image = [Drawing.Bitmap]::new($frame, $tw, $th)
    $codec = [Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
    $options = [Drawing.Imaging.EncoderParameters]::new(1)
    $options.Param[0] = [Drawing.Imaging.EncoderParameter]::new([Drawing.Imaging.Encoder]::Quality, [long]85)
    $buffer = [IO.MemoryStream]::new()
    $image.Save($buffer, $codec, $options)
    $buffer.WriteTo([Console]::OpenStandardOutput())
  } finally {
    foreach ($item in @($buffer, $options, $image, $graphics, $frame)) {
      if ($item) { $item.Dispose() }
    }
  }
}`

export async function captureWindowsDisplay(
  display: Pick<Display, 'bounds' | 'size' | 'scaleFactor'>,
  thumbnail: Size
): Promise<Uint8Array | undefined> {
  if (process.platform !== 'win32' || !process.env.SystemRoot) return undefined

  const { x, y } = screen.dipToScreenPoint(display.bounds)
  const dimensions = [
    x, y,
    Math.round(display.size.width * display.scaleFactor),
    Math.round(display.size.height * display.scaleFactor),
    thumbnail.width, thumbnail.height
  ]
  if (!dimensions.every(Number.isSafeInteger)) return undefined
  const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const { stdout } = await execute(
    shell,
    ['-NoProfile', '-NonInteractive', '-Command', captureScript, ...dimensions.map(String)],
    { windowsHide: true, timeout: 2500, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' }
  )
  return stdout
}
