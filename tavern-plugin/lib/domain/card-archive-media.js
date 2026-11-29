import { audioKind, imageKind, decodeMedia, MEDIA_PURPOSE_LIMITS } from '../vendor/card-archive/pack-v2/media.js'

const types = {png:'image/png',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',avif:'image/avif',mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',flac:'audio/flac',m4a:'audio/mp4',aac:'audio/aac'}
function check(ok) { if (!ok) throw Error('媒体结构、尺寸或扩展名不符') }
function dimensions(w,h) { check(w>0 && h>0 && w<=8192 && h<=8192 && w*h<=32*1024*1024) }

function gif(bytes) {
  check(bytes.length>=14)
  dimensions(bytes.readUInt16LE(6),bytes.readUInt16LE(8))
  let at=13, frames=0
  function table(flag) { if(flag&128) at+=3*(2**((flag&7)+1)); check(at<=bytes.length) }
  function blocks() {
    while(at<bytes.length) { const size=bytes[at++]; if(!size) return; at+=size }
    check(false)
  }
  table(bytes[10])
  while(at<bytes.length) {
    const type=bytes[at++]
    if(type===0x3b) { check(at===bytes.length && frames>0); return }
    if(type===0x21) { check(at<bytes.length); at++; blocks(); continue }
    check(type===0x2c && at+9<bytes.length)
    dimensions(bytes.readUInt16LE(at+4),bytes.readUInt16LE(at+6))
    const flags=bytes[at+8]; at+=9;table(flags)
    check(bytes[at]>=2 && bytes[at++]<=8)
    blocks();frames++
  }
  check(false)
}
function avif(bytes) {
  let foundBrand=false,foundData=false,foundSize=false
  function boxes(start,end,depth) {
    check(depth<6)
    let at=start
    while(at<end) {
      check(at+8<=end)
      let size=bytes.readUInt32BE(at),body=at+8
      const type=bytes.toString('ascii',at+4,at+8)
      if(size===0) size=end-at
      else if(size===1) { check(at+16<=end);size=Number(bytes.readBigUInt64BE(at+8));body+=8 }
      check(size>=body-at && at+size<=end)
      const limit=at+size
      if(depth===0 && type==='ftyp') {
        check(limit-body>=8)
        const brands=[bytes.toString('ascii',body,body+4)]
        for(let i=body+8;i+4<=limit;i+=4) brands.push(bytes.toString('ascii',i,i+4))
        foundBrand=brands.includes('avif') || brands.includes('avis')
      } else if(type==='meta') boxes(body+4,limit,depth+1)
      else if(type==='iprp'||type==='ipco') boxes(body,limit,depth+1)
      else if(type==='ispe') {
        check(body+12<=limit); dimensions(bytes.readUInt32BE(body+4),bytes.readUInt32BE(body+8));foundSize=true
      } else if((type==='mdat'||type==='idat') && limit>body) foundData=true
      at=limit
    }
  }
  boxes(0,bytes.length,0);check(foundBrand && foundSize && foundData)
}
function adts(bytes) {
  let at=0
  while(at<bytes.length) {
    check(at+7<=bytes.length && bytes[at]===255 && (bytes[at+1]&0xf6)===0xf0 && ((bytes[at+2]>>2)&15)<13)
    const len=((bytes[at+3]&3)<<11)|(bytes[at+4]<<3)|(bytes[at+5]>>5)
    check(len>((bytes[at+1]&1)?7:9) && at+len<=bytes.length)
    at+=len
  }
  check(at>0)
}
export async function inspectCardMedia(bytes,declared,loose) {
  const hint=String(declared||'').toLowerCase().replace(/^jpg$/,'jpeg')
  let ext=imageKind(bytes) || audioKind(bytes)
  if(loose && /^GIF8[79]a$/.test(bytes.toString('ascii',0,6))) ext='gif'
  if(loose && hint==='avif' && bytes.toString('ascii',4,8)==='ftyp') ext='avif'
  if(loose && hint==='aac') ext='aac'
  check(types[ext] && (!hint || ext===hint))
  if(types[ext].startsWith('image/')) check(bytes.length<=MEDIA_PURPOSE_LIMITS.image)
  if(ext==='gif') gif(bytes)
  else if(ext==='avif') avif(bytes)
  else if(ext==='aac') adts(bytes)
  else await decodeMedia(bytes,{ext,size:bytes.length})
  return {ext,mime:types[ext],type:types[ext].split('/')[0]}
}
