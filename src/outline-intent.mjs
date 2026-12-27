import {defaultRadius,radiusOf,validRadius} from './outline.mjs'

// 先取出机械要求，避免把 R2 读成器件位号、把 2 mm 读成板宽。
export function outlineRequest(text,prior){
  text=text.replace(/(?:PCB)?(?:板子)?(?:的)?(?:四个角|四角)(?:都)?(?:做圆|圆一下|做成圆弧|倒成圆弧)/gi,'板框圆角')
  if(!/圆角|倒圆|(?:板框层?|四角|四个角|板角)(?:改成|改为|用|做成|为)?(?:R\d|直角)|直角(?:板框|板边)|(?:^|[,。;!?])(?:改成|改为|恢复|使用|保留)?直角[。!]?$/i.test(text))return
  const reject=message=>({unsupported:[message]})
  const radii=new Set(),rest=[]
  const invalid='请给出统一的板框圆角半径，例如“板框圆角 R2 mm”。直角请写“板框直角”。'
  let preserve=false
  for(let part of text.split(/[,。;!?\n]/)){
    if(prior&&/^(?:(?:保持|保留|锁定|固定)(?:原有|原)?(?:板框|外形)?(?:长宽|大小|尺寸)|(?:板框|外形)?(?:长宽|大小|尺寸)(?:不变|不动|保持不变))$/.test(part))continue
    if(!/圆角|倒圆|直角(?!排针|排母|接头)|(?:板框层?|四角|四个角|板角)(?:改成|改为|用|做成|为)?R\d/i.test(part)){
      if(part)rest.push(part)
      continue
    }
    if(/(?:焊盘|外壳|屏幕|走线|铜皮|丝印|开窗|倒角|切角)(?:要|加|的|改为|做成)?圆角|(?:单个|一个|两个|三个|[123]个|左上|左下|右上|右下)角|分别(?:做|设|为)?R|不等(?:半径|圆角)/.test(part))
      return reject('只支持板框四角使用相同半径，不支持局部圆角或其他对象倒圆。')
    if(/(?:保留|保持|沿用|锁定|不改)(?:原来|原有|原|现有)?的?(?:板框层?)?圆角|圆角(?:半径)?(?:不变|不要动|别动|保持不变)/.test(part)){
      preserve=true
      if(!prior)return reject('新板没有可保留的圆角，请给出半径。')
    }
    // 板框 50×35mm 圆角和宽 50mm 圆角均不能拿尺寸末尾的数字作半径。
    const dims=[]
    part=part.replace(/(?:\d+(?:\.\d+)?(?:mm|毫米|cm|厘米)?[x×*乘✕]|(?:板宽|板高|宽|高)(?:为|是)?)\d+(?:\.\d+)?(?:mm|毫米|cm|厘米)?/gi,s=>{
      dims.push(s)
      return '尺寸占位符'
    })
    let value,matched=false
    const remove=(s,num,unit='')=>{
      if(matched)return s
      matched=true
      value=Number(num)
      if(/^(?:cm|厘米)$/i.test(unit))value=+(value*10).toFixed(8)
      return ''
    }
    if(/(?:取消|去掉|移除|删掉|不要|不用|无需|不加|不做|去除)(?:板框层?)?圆角|直角(?!排针|排母|接头)/.test(part)){
      if(/R\d|[0-9.]mm|[0-9.]毫米/i.test(part)&&/圆角/.test(part))return reject(invalid)
      value=0
      part=part.replace(/(?:取消|去掉|移除|删掉|不要|不用|无需|不加|不做|去除)(?:板框层?)?圆角|直角/,'')
    }else{
      part=part.replace(/(?:圆角|倒圆角?|四个角|四角|板角|板框层?)(?:的)?(?:半径)?(?:改成|改为|调整为|设为|设成|取|为|是|用|做成|采用|:|=)?R?([+-]?[\d.]+)(mm|毫米|cm|厘米)?(?![\d.a-z×*])/i,remove)
      if(!matched)part=part.replace(/(?:R|半径(?:为|是)?)([+-]?[\d.]+)(mm|毫米|cm|厘米)?(?:的)?(?:圆角|倒圆角?)/i,remove)
      if(!matched)part=part.replace(/([+-]?[\d.]+)(mm|毫米|cm|厘米)(?:的)?圆角/i,remove)
      if(!matched&&/圆角|倒圆/.test(part)){
        if(/(?:圆角|倒圆角?)(?:半径)?(?:为|用|改为|改成|设为|是)?(?:R|[\d.+-]|[一二两三四五六七八九十]毫米)|(?:半径|直径|英寸|密耳|mil|增大|缩小|更大|更小)/i.test(part))return reject(invalid)
        value=preserve?radiusOf(prior):defaultRadius
        if(preserve&&!value)return reject('父版为直角，如需改版请写“板框加圆角”。')
      }
      part=part.replace(/倒圆角?|圆角/,'')
    }
    if(!validRadius(value)||/圆角|倒圆|(?:和|或|到|至|~|[-—–])R\d|R[\d.]+(?:mm|毫米)|(?:或|~)\d+(?:mm|毫米)/i.test(part))return reject(invalid)
    radii.add(value)
    // 仅清理圆角附带的动词和主语。其余功能、锁定词和尺寸仍交给原解析器核验。
    part=part.replace(/(?:请|麻烦|帮我)?(?:把|给|将)?(?:PCB)?(?:板子)?(?:的)?(?:板框层?|板边|板角|四个角|四角)(?:都|的)?(?:记得|需要|要|请|也|改成|改为|设为|设成|做成|加上|加|增加|添加|改|采用|用|为|做)*/gi,'')
      .replace(/(?:记得|请|帮我|改为|改成|设成|恢复|增加|加上|加|做成|做|带|要|用|的|保留|原有|原来|保持|不变|不要动|别动|沿用|锁定|有|了|啊|吧|是)+$/,'')
    if(dims.length)part=part.replace(/尺寸占位符/g,()=>dims.shift())
    if(part)rest.push(part)
  }
  if(radii.size!==1)return reject(invalid)
  const [cornerRadiusMm]=radii
  if(prior&&radiusOf(prior)!==cornerRadiusMm&&(preserve||/(?:锁定|保持|保留)(?:原有|原)?板框(?!尺寸|大小|长宽|宽高)|板框(?:形状|轮廓)?(?:不变|不动|锁定)/.test(text)))
    return reject('要求保留原板框与修改圆角冲突。若仅保持尺寸，请写“板框尺寸不变”。')
  return {text:rest.join(','),cornerRadiusMm}
}
