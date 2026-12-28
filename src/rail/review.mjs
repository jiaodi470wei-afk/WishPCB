// Render from numerical channel requirements only. Reuse the signed nets
// that were checked against both P1 and PCB1, including the polarity.
import {ids,signals} from './catalog.mjs'

export const railStyles=`
.rails{margin:12px 0;padding:12px 16px;border:1px solid #c3d8d0;border-radius:10px;background:white}
.rails nav,.wires{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.rails button[aria-pressed=true]{color:white;background:#096855}
.rails nav button{font-size:14px;line-height:1.5;text-align:left}
.rails span{display:block;font:12px/1.55 Consolas,monospace}
.rails p{font-size:14px;margin:4px 0 10px}
.wires{min-height:34px;margin-bottom:10px;font-size:14px}
.wires:empty{display:none}
.wires button{background:#edf5ee;border-color:#c1d8ca}
.wires button:hover{background:#096855}
.rail-table{overflow:auto}
.rail-table table{width:100%;font-size:14px;font-variant-numeric:tabular-nums;border-collapse:collapse;white-space:nowrap}
.rail-table td,.rail-table th{text-align:right;padding:5px 10px;border-bottom:1px solid #dfe9e4}
.rail-table td:first-child,.rail-table th:first-child{text-align:left}
.rail-table .active{background:#e1f4e7}
.rail-table th{background:#edf5ee}
@media(max-width:620px){.rails{padding:11px}.rails nav button{flex:auto}.wires{font-size:12px}}
@media print{.rail-table{overflow:visible}.rail-table table{font-size:10px}.rail-table td,.rail-table th{padding:2px 4px}form,section>div button,#links{display:none}}`

export function railReview(t){
  const buttons=[],rows=[]
  for(const {i,mA,mV,mOhm} of t.io){
    const {port,monitor,shunt}=ids(i),{input,out}=signals(i),ch='CH'+(1+i)
    buttons.push(`<button type="button" data-target="${ch}" data-lane="${input} ${out}" data-port="${port}" data-probe="${monitor}" data-shunt="${shunt}" aria-pressed="false">${ch}　·　${port}<span>${mV/1000} V / ${mA} mA</span></button>`)
    rows.push(`<tr data-point="${ch}"><td>${ch}　${port}　${monitor}</td><td>${shunt}　${mOhm} mΩ</td><td>${mA/2} mA</td><td>${mA*mOhm/2000} mV</td><td>${mV*t.underPct/100000} V</td><td>${mA*t.overPct/100} mA</td></tr>`)
  }
  return `<div class="rails">
<b>按通道查看正极串接路径</b>
<p>元件朝上，接线端子在下。右侧 IN+（2）接限流电源正极，左侧 OUT+（1）接负载正极。<strong>两个端子孔都接正极。</strong>负载负极在板外回电源。先确认等电位，再断电接 J10 共地参考。无隔离或切断功能。</p>
<nav aria-label="选择测量通道">${buttons.join('')}</nav>
<details><summary>首板核对表　·　半量程理论值与报警点</summary>
<p>先检查装配方向和短路，再单独给仪表供电。由低限流开始，逐路核对零点和已知电流。表内为分流电阻两端的标称压差，不含铜线、焊盘及接触压降。请用独立仪表核对，记录实测误差和温升。</p>
<div class="rail-table"><table><thead><tr><th>接线与测量</th><th>分流电阻</th><th>半量程电流</th><th>理想压差</th><th>欠压低于</th><th>电流达到</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
<small>门限按配置计算，受分辨率、偏置和公差影响。先连好所有通道再测报警，悬空输入可能误报。故障灯和软件记录不能保护负载。</small></details></div>
<div id="wires" class="wires"></div>`
}
