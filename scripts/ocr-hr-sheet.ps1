Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

Function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}

Function AwaitAction($WinRtAction) {
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and !$_.IsGenericMethod
  })[0]
  $netTask = $asTask.Invoke($null, @($WinRtAction))
  $netTask.Wait(-1) | Out-Null
}

$ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $ocrEngine) {
  Write-Error "No OCR engine"
  exit 1
}

$paths = @(
  "C:\Users\Duc\.cursor\projects\d-tin-WeWin-AdminPanel\assets\_F1769087-F67E-43D4-97FD-5C83C515DEAF_-86c77174-a683-4809-80e4-3f2d508b8de4.png",
  "C:\Users\Duc\.cursor\projects\d-tin-WeWin-AdminPanel\assets\_80906B46-8453-4F0B-B359-FD288741A18B_-e8d41022-8f48-4155-a091-417ffedbb6ce.png",
  "C:\Users\Duc\.cursor\projects\d-tin-WeWin-AdminPanel\assets\_95285C59-9D29-4E90-AF08-F0F5D574E51A_-dd7e385c-e82b-4ce2-8f60-1197002aeafd.png"
)

foreach ($path in $paths) {
  Write-Output "===== $(Split-Path $path -Leaf) ====="
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $softwareBmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Await ($ocrEngine.RecognizeAsync($softwareBmp)) ([Windows.Media.Ocr.OcrResult])
  Write-Output $result.Text
  Write-Output ""
  $stream.Dispose()
}
