// 毫米。旧工程未记录半径时必须按原来的直角回读，只有新设计会使用缺省值。
export const defaultRadius = 2
export const validRadius = r => Number.isFinite(r) && r >= 0 && r === +r.toFixed(3)
export const radiusOf = board => board.cornerRadiusMm === undefined ? 0 : board.cornerRadiusMm
export const outlineLabel = board => radiusOf(board) ? '四角 R'+radiusOf(board)+' mm' : '直角'

// 圆角矩形内为正，板外为负。上下翻转坐标系不影响距离。轮廓是凸集，
// 线段两端、轴对齐矩形离角最近的顶点通过，就能保证整段 / 整框通过。
export function edgeDistance(board,x,y){
  const r=radiusOf(board)
  const a=Math.min(x,board.widthMm-x),b=Math.min(y,board.heightMm-y)
  return a<r&&b<r ? r-Math.hypot(r-a,r-b) : Math.min(a,b)
}
export function boxDistance(board,left,top,right,bottom){
  return edgeDistance(board,Math.min(left,board.widthMm-right),Math.min(top,board.heightMm-bottom))
}

// 从左边下方切点起，左下角原点，顺时针。偏移量为当前起点到圆心的 I、J。
// 显式闭合，保留圆弧，制造文件不能用短折线逼近。
export function outlinePath(board){
  const {widthMm:w,heightMm:h}=board,r=radiusOf(board)
  if(!validRadius(r)||2*r>=Math.min(w,h))throw new Error('板框圆角半径须非负且小于短边的一半，最多三位小数。')
  return r ? [[0,r],[0,h-r],[r,h,r,0],[w-r,h],[w,h-r,0,-r],[w,r],[w-r,0,-r,0],[r,0],[0,r,0,r]]
    : [[0,0],[0,h],[w,h],[w,0],[0,0]]
}

// 工程源文件用 mil。专业版重新序列化后保留到 0.0001 mil。
export function matchesOutline(board,rows){
  if(rows?.length!==1)return false
  const {widthMm:w,heightMm:h}=board
  const {path,locked,polyType,layerId,width,netName}=rows[0]
  const near=(value,mm)=>Number.isFinite(value)&&Math.abs(value*.0254-mm)<.000005
  return polyType==='BOARD_OUTLINE'&&layerId===11&&locked===true&&netName===''&&near(width,.1)&&
    Array.isArray(path)&&path.length===7&&path[0]==='R'&&path[5]===0&&
    [0,h,w,h].every((mm,i)=>near(path[i+1],mm))&&near(path[6],radiusOf(board))
}
