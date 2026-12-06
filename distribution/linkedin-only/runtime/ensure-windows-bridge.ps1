# Start the packaged daemon under the signed-in user's task scheduler.
# The action resolves to the stable installation path across runtime replacements.
param([Parameter(Mandatory=$true)][string]$NodePath, [ValidateRange(1,120)][int]$WaitSeconds = 60)
$ErrorActionPreference = 'Stop'
$daemon = Join-Path $PSScriptRoot 'node_modules\@jackwener\opencli\dist\src\daemon.js'
if (!(Test-Path -LiteralPath $daemon -PathType Leaf)) { throw 'Packaged OpenCLI daemon missing' }
function Read-Bridge {
    # An HTTP request can time out before Windows reports a refused connection.
    # Check the local TCP table first; preserve errors from an occupied port.
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if (!($listeners | Where-Object { $_.Port -eq 19825 })) { return }
    $request = [Net.HttpWebRequest]::Create('http://127.0.0.1:19825/status')
    $request.Proxy = $null
    $request.Timeout = 1500
    $request.Headers.Add('X-OpenCLI','1')
    try { $response = $request.GetResponse() }
    catch {
        # PowerShell 5.1 can wrap WebException in MethodInvocationException.
        for ($cause = $_.Exception; $null -ne $cause; $cause = $cause.InnerException) {
            if ($cause -is [Net.Sockets.SocketException] -and
                $cause.SocketErrorCode -eq 'ConnectionRefused') { return }
        }
        throw
    }
    try {
        $reader = New-Object IO.StreamReader($response.GetResponseStream())
        try { $status = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        if (!$status.ok -or !$status.pid -or !$status.daemonVersion) { throw 'Unexpected service on bridge port' }
        return $status
    } finally { $response.Close() }
}
$started = $false
$status = Read-Bridge
if (!$status) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $name = 'Hunter-LinkedIn-Bridge-' + $identity.User.Value
    $arguments = '"' + $daemon + '"'
    $tasks = @(Get-ScheduledTask -TaskPath '\' | Where-Object TaskName -eq $name)
    $action = New-ScheduledTaskAction -Execute $NodePath -Argument $arguments
    $principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    if (!$tasks.Count) {
        Register-ScheduledTask -TaskName $name -Action $action -Principal $principal -Settings $settings | Out-Null
    } elseif ($tasks[0].Actions.Count -ne 1 -or $tasks[0].Actions[0].Arguments -ne $arguments) {
        throw 'Existing bridge task has a different installation path'
    } elseif ($tasks[0].Actions[0].Execute -ne $NodePath) {
        Set-ScheduledTask -TaskName $name -Action $action | Out-Null
    }
    Start-ScheduledTask -TaskName $name
    $started = $true
    $deadline = [DateTime]::UtcNow.AddSeconds($WaitSeconds)
    while (!$status -and [DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 350
        $status = Read-Bridge
    }
    if (!$status) {
        @{status='starting'; ready=$false; task_name=$name; next_action='check_status_do_not_restart'} | ConvertTo-Json -Compress
        exit 0
    }
}
@{status='ready'; ready=$true; started=$started; pid=$status.pid; daemonVersion=$status.daemonVersion; extensionConnected=$status.extensionConnected} | ConvertTo-Json -Compress
