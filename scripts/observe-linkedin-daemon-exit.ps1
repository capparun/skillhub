# Run from a separate PowerShell before reproducing the failure in WorkBuddy.
# Holds a real process handle so ExitCode remains readable after termination.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$RuntimeRoot,
    [ValidateRange(5,600)][int]$WatchSeconds = 120,
    [string]$EvidenceDirectory = (Get-Location).Path
)
$ErrorActionPreference = 'Stop'
$scriptPath = (Resolve-Path -LiteralPath (Join-Path $RuntimeRoot 'node_modules/@jackwener/opencli/dist/src/daemon.js')).Path
$null = [IO.Directory]::CreateDirectory($EvidenceDirectory)
$log = Join-Path $EvidenceDirectory ('daemon-exit-' + [Guid]::NewGuid().ToString('N') + '.jsonl')
function Save-Observation($Observation) {
    $Observation.time = [DateTimeOffset]::Now.ToString('o')
    Add-Content -LiteralPath $log -Value ($Observation | ConvertTo-Json -Compress) -Encoding UTF8
}
Save-Observation @{event='watch-start'; hostName=$env:COMPUTERNAME; daemonScript=$scriptPath}
function Save-BridgeSnapshot {
    $snapshot = @{event='bridge-snapshot'}
    try {
        $listeners = Get-NetTCPConnection -State Listen | Where-Object LocalPort -eq 19825
        $snapshot.listenerPids = @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)
    } catch { $snapshot.listenerError = $_.Exception.Message }
    $response = $null
    try {
        $request = [Net.HttpWebRequest]::Create('http://127.0.0.1:19825/status')
        $request.Proxy = $null
        $request.Timeout = 2000
        $request.ReadWriteTimeout = 2000
        $request.AllowAutoRedirect = $false
        $request.Headers.Add('X-OpenCLI', '1')
        $response = $request.GetResponse()
        $snapshot.httpStatus = [int]$response.StatusCode
        $reader = New-Object IO.StreamReader($response.GetResponseStream())
        try { $status = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        $snapshot.daemonPid = $status.pid
        $snapshot.version = $status.daemonVersion
    } catch {
        $snapshot.statusError = $_.Exception.Message
        if ($_.Exception.Response) { $response = $_.Exception.Response; $snapshot.httpStatus = [int]$response.StatusCode }
    } finally { if ($response) { $response.Close() } }
    Save-Observation $snapshot
}
$timer = [Diagnostics.Stopwatch]::StartNew()
$observed = $false
while ($timer.Elapsed.TotalSeconds -lt $WatchSeconds) {
    $rows = Get-CimInstance Win32_Process -Filter "Name='node.exe'"
    foreach ($row in $rows) {
        if (!$row.CommandLine -or $row.CommandLine.IndexOf($scriptPath,[StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
        $process = $null
        try {
            $process = [Diagnostics.Process]::GetProcessById($row.ProcessId)
            $null = $process.Handle
            if ([Math]::Abs(($process.StartTime - $row.CreationDate).TotalSeconds) -gt 1) { continue }
            $observed = $true
            Save-Observation @{event='observed'; processId=$process.Id; parentProcessId=$row.ParentProcessId; session=$process.SessionId}
            Save-BridgeSnapshot
            $remaining = [Math]::Max(0, [int](1000*$WatchSeconds - $timer.ElapsedMilliseconds))
            if ($process.WaitForExit($remaining)) {
                Save-Observation @{event='exited'; processId=$process.Id; exitCode=$process.ExitCode}
            } else {
                Save-Observation @{event='alive-at-deadline'; processId=$process.Id}
            }
            break
        } catch {
            Save-Observation @{event='observation-error'; processId=$row.ProcessId; message=$_.Exception.Message}
        } finally {
            if ($null -ne $process) { $process.Dispose() }
        }
    }
    if ($observed) { break }
    Start-Sleep -Milliseconds 250
}
if (!$observed) { Save-Observation @{event='no-matching-handle'} }
Save-BridgeSnapshot
Write-Output $log
