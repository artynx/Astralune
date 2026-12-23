$ErrorActionPreference = "Stop"
$runOnce = $false
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName System.Runtime.WindowsRuntime

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$mediaSessionType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSession, Windows.Media.Control, ContentType=WindowsRuntime]
$mediaPropertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime]
$asTaskMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object {
    $_.Name -eq "AsTask" -and
    $_.IsGenericMethod -and
    $_.GetParameters().Count -eq 1
  } |
  Select-Object -First 1

function Wait-WinRtOperation($operation, [Type]$resultType) {
  $task = $asTaskMethod.MakeGenericMethod($resultType).Invoke($null, @($operation))
  return $task.GetAwaiter().GetResult()
}

function Write-Message($message) {
  [Console]::Out.WriteLine(($message | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}

function Write-Unavailable {
  Write-Message @{ state = "unavailable" }
}

$manager = Wait-WinRtOperation $managerType::RequestAsync() $managerType
$wasUnavailable = $false
$lastError = ""

while ($true) {
  try {
    $session = $null
    foreach ($candidate in $manager.GetSessions()) {
      if ($candidate.SourceAppUserModelId -match "(?i)spotify") {
        $session = $candidate -as $mediaSessionType
        break
      }
    }

    if (-not $session) {
      if (-not $wasUnavailable) {
        Write-Unavailable
        $wasUnavailable = $true
      }
      if ($runOnce) { break }
      $lastError = ""
      Start-Sleep -Milliseconds 1000
      continue
    }

    $properties = Wait-WinRtOperation `
      $session.TryGetMediaPropertiesAsync() `
      $mediaPropertiesType
    $timeline = $session.GetTimelineProperties()
    $playbackInfo = $session.GetPlaybackInfo()
    $title = [string]$properties.Title
    $artist = [string]$properties.Artist
    $album = [string]$properties.AlbumTitle

    if ([string]::IsNullOrWhiteSpace($title)) {
      if (-not $wasUnavailable) {
        Write-Unavailable
        $wasUnavailable = $true
      }
      if ($runOnce) { break }
      $lastError = ""
      Start-Sleep -Milliseconds 1000
      continue
    }

    $duration = [Math]::Max(
      0,
      ($timeline.EndTime - $timeline.StartTime).TotalSeconds
    )
    $position = [Math]::Max(0, $timeline.Position.TotalSeconds)
    $isPlaying = $playbackInfo.PlaybackStatus.ToString() -eq "Playing"
    if ($isPlaying) {
      $elapsed = ([DateTimeOffset]::Now - $timeline.LastUpdatedTime).TotalSeconds
      $position += [Math]::Max(0, $elapsed)
    }
    if ($duration -gt 0) {
      $position = [Math]::Min($position, $duration)
    }

    $identity = "{0}|{1}|{2}|{3}|{4}" -f `
      $session.SourceAppUserModelId, $title, $artist, $album, [Math]::Round($duration)
    $sha256 = [Security.Cryptography.SHA256]::Create()
    try {
      $digest = $sha256.ComputeHash([Text.Encoding]::UTF8.GetBytes($identity))
    } finally {
      $sha256.Dispose()
    }
    $trackId = [BitConverter]::ToString($digest).
      Replace("-", "").
      ToLowerInvariant().
      Substring(0, 20)

    Write-Message @{
      trackId = $trackId
      title = $title.Substring(0, [Math]::Min(500, $title.Length))
      artist = $artist.Substring(0, [Math]::Min(300, $artist.Length))
      album = $album.Substring(0, [Math]::Min(500, $album.Length))
      currentTime = [Math]::Round($position, 3)
      duration = [Math]::Round($duration, 3)
      isPlaying = $isPlaying
    }
    $wasUnavailable = $false
    $lastError = ""
    if ($runOnce) { break }
  } catch {
    $message = $_.Exception.Message
    if ($message -ne $lastError) {
      Write-Message @{ state = "error"; message = $message }
      $lastError = $message
    }
    if ($runOnce) { break }
  }

  Start-Sleep -Milliseconds 1000
}
