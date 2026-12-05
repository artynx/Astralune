
Add-Type -AssemblyName System.Runtime.WindowsRuntime

function Wait-WinRT {
    param(
        $Operation,
        [Type]$ResultType
    )

    $method = [System.WindowsRuntimeSystemExtensions].GetMethods() |
        Where-Object {
            $_.Name -eq "AsTask" -and
            $_.IsGenericMethod -and
            $_.GetParameters().Count -eq 1 -and
            $_.GetParameters()[0].ParameterType.Name -eq "IAsyncOperation`1"
        } |
        Select-Object -First 1

    $genericMethod = $method.MakeGenericMethod($ResultType)
    $task = $genericMethod.Invoke($null, @($Operation))

    return $task.GetAwaiter().GetResult()
}

try {
    $managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]

    $manager = Wait-WinRT `
        ($managerType::RequestAsync()) `
        $managerType

    $session = $manager.GetCurrentSession()

    if ($null -eq $session) {
        Write-Host "No active media session found." -ForegroundColor Yellow
        exit
    }

    $propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]

    $properties = Wait-WinRT `
        ($session.TryGetMediaPropertiesAsync()) `
        $propertiesType

    $playback = $session.GetPlaybackInfo()
    $timeline = $session.GetTimelineProperties()

    Write-Host "`n--- YOUTUBE MUSIC DETECTION TEST ---" -ForegroundColor Cyan

    Write-Host "TITLE:     $($properties.Title)"
    Write-Host "ARTIST:    $($properties.Artist)"
    Write-Host "ALBUM:     $($properties.AlbumTitle)"
    Write-Host "APP ID:    $($session.SourceAppUserModelId)"
    Write-Host "PLAYBACK:  $($playback.PlaybackStatus)"
    Write-Host "POSITION:  $($timeline.Position.TotalSeconds) seconds"
    Write-Host "DURATION:  $($timeline.EndTime.TotalSeconds) seconds"

    Write-Host "`nDetection test completed." -ForegroundColor Green
}
catch {
    Write-Host "`nDetection failed:" -ForegroundColor Red
    Write-Host $_.Exception.Message
}
