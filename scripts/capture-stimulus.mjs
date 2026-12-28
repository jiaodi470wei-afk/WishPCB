// Independent digital test fixture. It synthesizes pin levels on a continuous
// timeline, then samples at a freely offset phase. No physical I/O is used.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {asCSV,asVCD,fromCSV,decodeFrame,metrics} from '../src/capture/fw/codec.mjs'

const mosi=[0xa6,0x00,0xff,0xaa,0x81,0x7e,0x3c,0x69]
const miso=[0x39,0xff,0x00,0x55,0x18,0xe7,0x42,0x96]
const i2c=[0x5a,0xa5,0x00,0xff]
const serial=[[0x55,0x00,0x81,0xff,0x24],[0x80,0x01,0xaa,0x7e,0x42]]
export function stimulus(p,{phase=.37,mode=p.spiMode??0,lsb=p.lsbFirst??false,
    spiHz=p.spiHz??250000,i2cHz=p.i2cHz??100000,baud=p.uartBaud??230400}={}){
  const {sampleHz:hz,frame,pre,decode:d}=p
  assert.ok(phase>=0&&phase<1)
  assert.ok(d.spi?.length===4&&d.i2c?.length===2)
  assert.ok([spiHz,i2cHz,...(d.uart?[baud]:[])].every(f=>f>0&&f*8<=hz))
  const data=new Uint8Array(frame)
  // from/to are expressed in seconds relative to the trigger marker.
  const edge=t=>Math.ceil(pre+hz*t-phase)
  const high=(k,from,to,level=1)=>{
    if(!level)return
    for(let i=Math.max(edge(from),0);i<Math.min(frame,edge(to));i++)data[i]|=1<<k
  }
  const [clk,tx,rx,cs]=d.spi,polarity=mode>>1
  const half=.5/spiHz,begin=-32/spiHz
  const finish=begin+mosi.length*8/spiHz
  high(cs,-Infinity,begin-2*half)
  high(clk,-Infinity,begin,polarity)
  for(let j=0;j<8*mosi.length;j++){
    const t=begin+j/spiHz
    high(clk,t,t+half,!polarity)
    high(clk,t+half,t+2*half,polarity)
    const shift=lsb?j%8:7-j%8
    const change=t-(mode%2?0:half)
    high(tx,change,change+2*half,(mosi[j>>3]>>shift)&1)
    high(rx,change,change+2*half,(miso[j>>3]>>shift)&1)
  }
  high(clk,finish,Infinity,polarity)
  high(cs,finish+2*half,Infinity)
  // SDA changes partway through SCL low, apart from START and STOP.
  const [scl,sda]=d.i2c,period=1/i2cHz
  let t=-18*period
  high(scl,-Infinity,t);high(sda,-Infinity,t-period*.5)
  for(const value of i2c)for(let n=7;n>=-1;n--){
    high(scl,t+.5*period,t+period)
    high(sda,t+.18*period,t+1.18*period,n>=0&&((value>>n)&1))
    t+=period
  }
  high(scl,t+.5*period,Infinity);high(sda,t+period,Infinity)

  // UART starts are deliberately asynchronous to both clocks. Keep
  // consecutive bytes contiguous, including one stop bit but no spare gap.
  for(const [j,k] of (d.uart??[]).entries()){
    const offset=(-24.13+j*.7)/baud
    high(k,-Infinity,offset)
    for(const [m,v] of serial[j].entries()){
      for(let n=0;n<9;n++)high(k,offset+(10*m+1+n)/baud,offset+(10*m+2+n)/baud,n===8||(v>>n)&1)
    }
    high(k,offset+10*serial[j].length/baud,Infinity)
  }
  const options={mode,lsb,baud}
  const events=verifySignals(p,data,{...options,spiHz,i2cHz})
  return {data,events,spiHz,i2cHz,...options}
}

export function verifySignals(p,data,{mode,lsb,baud,spiHz,i2cHz}){
  const events=decodeFrame(p,data,{mode,lsb,baud})
  const of=key=>events.filter(e=>e.type===key)
  assert.ok(events.every(e=>e.ok))
  assert.deepEqual(of('SPI').map(e=>e.tx),mosi)
  assert.deepEqual(of('SPI').map(e=>e.rx),miso)
  assert.deepEqual(of('I²C').map(e=>e.value??e.text),['START',i2c[0]>>1,...i2c.slice(1),'STOP'])
  assert.ok(of('I²C').slice(1,-1).every(e=>e.ack))
  for(const [i,k] of (p.decode.uart??[]).entries())
    assert.deepEqual(of('UART').filter(e=>e.channel===k).map(e=>e.value),serial[i])
  for(const [k,f] of [[p.decode.spi[0],spiHz],[p.decode.i2c[0],i2cHz]]){
    const stats=metrics(data,k)
    assert.ok(stats.cycles>30&&Math.abs(stats.period-p.sampleHz/f)*stats.cycles<=1.000001)
  }
  return events
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const output=process.argv.includes('--export')
  for(const key of ['scope','deep']){
    const json=async name=>JSON.parse(await readFile(new URL('../docs/'+name+'-18.json',import.meta.url),'utf8'))
    const row=key==='scope'?await json(key):(await json('capture')).rows.find(e=>e.computed.name===key)
    const p=row.computed.profile,q=stimulus(p)
    const csv=asCSV(p,q.data),vcd=asVCD(p,q.data)
    assert.deepEqual(fromCSV(p,csv),q.data)
    console.log(key,p.key,q.events.length,'events',q.spiHz,'SCK',q.i2cHz,'SCL',p.decode.uart?q.baud+' baud':'')
    if(output){
      assert.match(p.key,/^[A-F0-9]{12}$/)
      await mkdir('artifacts',{recursive:true})
      const root=await mkdtemp(resolve('artifacts','stimulus-'+p.key+'-'))
      console.log(root)
      for(const [ext,data] of Object.entries({csv,vcd}))
        await writeFile(resolve(root,'test.'+ext),data,{flag:'wx'})
    }
  }
}
