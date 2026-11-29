import { execFile } from 'node:child_process'

// Text and voice IDs go through stdin, never through PowerShell command parsing.
const speechScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())) | ConvertFrom-Json
$keys = foreach ($root in @('Speech_OneCore', 'Speech')) {
  $path = "HKLM:\SOFTWARE\Microsoft\$root\Voices\Tokens"
  if (Test-Path $path) { Get-ChildItem $path }
}
$voices = @(foreach ($key in $keys) {
  $token = New-Object -ComObject SAPI.SpObjectToken
  $token.SetId($key.Name)
  $language = $token.GetAttribute('Language').Split(';')[0]
  if (([Convert]::ToInt32($language,16) -band 1023) -eq 4) {
    [pscustomobject]@{ id=$key.PSChildName; name=$token.GetDescription(); token=$token }
  }
})
if ($data.action -eq 'voices') {
  [Console]::Write((ConvertTo-Json -Compress -InputObject @{voices=@($voices | Select-Object id,name)}))
} else {
  $chosen = $voices | Where-Object { $_.id -eq $data.voice } | Select-Object -First 1
  if (!$chosen) { throw 'Selected local Chinese voice is unavailable' }
  $synth = New-Object -ComObject SAPI.SpVoice
  $stream = New-Object -ComObject SAPI.SpMemoryStream
  $format = New-Object -ComObject SAPI.SpAudioFormat
  $format.Type = 22
  $stream.Format = $format
  $synth.Voice = $chosen.token
  $synth.AudioOutputStream = $stream
  [void]$synth.Speak($data.text,16)
  [Console]::Write([Convert]::ToBase64String([byte[]]$stream.GetData()))
}
`

function windowsSpeech(request) {
  const command = Buffer.from(speechScript, 'utf16le').toString('base64')
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', ['-NoProfile','-NonInteractive','-EncodedCommand',command],
      { windowsHide: true, maxBuffer: 24 * 1024 * 1024, timeout: 60000 }, (error, stdout) => {
        if (error) reject(Error('Windows 本地中文语音合成失败，请检查已安装的语音'))
        else resolve(stdout.trim())
      })
    child.stdin.on('error', reject)
    child.stdin.end(Buffer.from(JSON.stringify(request)).toString('base64'))
  })
}

export async function listLocalSpeechVoices() {
  return process.platform === 'win32' ? JSON.parse(await windowsSpeech({ action:'voices' })) : { voices:[] }
}

export async function synthesizeLocalSpeech({ text, voice }) {
  if (process.platform !== 'win32') throw Error('当前系统未提供 Windows 中文语音')
  if (typeof text !== 'string' || !text.trim() || text.length > 240 || typeof voice !== 'string' || voice.length > 160) throw Error('朗读片段或声音无效')
  const pcm = Buffer.from(await windowsSpeech({ action:'speak', text, voice }), 'base64')
  if (!pcm.length || pcm.length % 2) throw Error('本地朗读未生成有效音频')
  const header = Buffer.alloc(44)
  header.write('RIFF'); header.writeUInt32LE(36 + pcm.length,4); header.write('WAVEfmt ',8)
  header.writeUInt32LE(16,16); header.writeUInt16LE(1,20); header.writeUInt16LE(1,22)
  header.writeUInt32LE(22050,24); header.writeUInt32LE(44100,28); header.writeUInt16LE(2,32); header.writeUInt16LE(16,34)
  header.write('data',36); header.writeUInt32LE(pcm.length,40)
  return { audio:Buffer.concat([header,pcm]).toString('base64'), mime:'audio/wav' }
}
