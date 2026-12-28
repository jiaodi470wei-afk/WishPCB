// Hardware proofs bind the immutable workspace snapshot. A host or MCU fix
// must never edit that snapshot, copy an EDA proof or trust changed sources.
// Publish regenerated software for the same verified pinout and retain each
// replaced source as plain text with both hashes, including the old HTML.
import {createHash} from 'node:crypto'
import {coreFirmware} from '../auto/firmware.mjs'
import {hubProfile} from './firmware.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex')
const previous={
  'firmware/can.h':'347317b497f2c1739d5cf1dddada3a2bcc513a6e989ca9b852ea8fe084b531ba',
  'firmware/main.c':'f8d7563f7264789983ba6d68316ba082b00ed3d41096e47de8aee9b3c4129393'
}
export function releaseFiles(v,verified){
  if(!v.spec.hub)return verified
  const files={...verified},changes=[],spec=v.spec
  const current=coreFirmware(v.board,spec)
  const prior=Object.entries(previous).every(([path,hash])=>v.files[path]===hash)
  for(const [path,source] of Object.entries(current)){
    const saved=verified[path],fresh=Buffer.from(source)
    if(!saved||sha(saved)!==v.files[path])throw Error('通信软件快照不符 '+path)
    if(saved.equals(fresh))continue
    if(!prior||!Object.hasOwn(previous,path)&&!['firmware/link.html','firmware/BUILD.md'].includes(path))
      throw Error('通信软件与当前板图不匹配，请生成新版本。'+path)
    if(path==='firmware/link.html'&&!saved.includes('const design='+JSON.stringify(hubProfile(spec))))
      throw Error('旧版调试页与板上配置码不匹配。')
    const original='snapshot/'+path+'.txt'
    files[original]=saved
    files[path]=fresh
    changes.push({path,original,before:sha(saved),after:sha(fresh)})
  }
  if(changes.length){
    const release={schema:1,id:v.id,profile:hubProfile(spec).key,designSha256:sha(verified['design.json']),changes,
      note:'硬件、引脚和协议不变。firmware 为更新后程序。按 original 字段取回原始文件可核验 design.json 中的历史哈希。旧调试页只供溯源。'}
    files['firmware-release.json']=Buffer.from(JSON.stringify(release,null,2)+'\n')
  }
  return files
}
