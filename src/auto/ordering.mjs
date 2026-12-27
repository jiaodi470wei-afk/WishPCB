// References to the exact manufacturer part, not an association with an
// online EDA library. Do not infer a product from resistance or package alone.
const numbers=new Map([
  ['WCH','CH32V003F4P6','C5187096'],
  ['YAGEO','CC0603KRX7R9BB104','C14663'],
  ['YAGEO','CC1206KKX7R8BB106','C70462'],
  ['YAGEO','RC0603FR-0710KL','C98220'],
  ['YAGEO','RC0603FR-074K7L','C99782'],
  ['YAGEO','RC0603FR-072K2L','C114662'],
  ['YAGEO','RC0603FR-0710RL','C109318'],
  ['YAGEO','RC0603FR-07330RL','C105881'],
  ['YAGEO','RC0603FR-07100KL','C14675'],
  ['Lite-On','LTST-C190KRKT','C94869'],
  ['Alpha & Omega Semiconductor','AO3400A','C20917'],
  ['Diodes Incorporated','1N5819HW-7-F','C82544'],
  ['Same Sky','CMI-9605IC-0580T','C3811713'], // listed by LCSC under CUI
  ['Samtec','TSW-102-07-G-S','C7402729'],
  ['Samtec','TSW-103-07-G-S','C3335811'],
  ['Samtec','TSW-104-07-G-S','C3335156']
].map(([maker,mpn,lcsc])=>[maker+'|'+mpn,lcsc]))

export function matchCodes(parts){
  for(const c of parts){
    const p=c.source
    const lcsc=p&&!p.lcsc&&numbers.get(p.maker+'|'+p.mpn)
    if(lcsc)c.source={...p,lcsc}
  }
}
