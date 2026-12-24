export interface QrCodeResult { version: number; size: number; modules: boolean[][]; }

export const QR_BLOCK_TABLE = [[26,10,1,16,0,0],[44,16,1,28,0,0],[70,26,1,44,0,0],[100,18,2,32,0,0],[134,24,2,43,0,0],[172,16,4,27,0,0],[196,18,4,31,0,0],[242,22,2,38,2,39],[292,22,3,36,2,37],[346,26,4,43,1,44],[404,30,1,50,4,51],[466,22,6,36,2,37],[532,22,8,37,1,38],[581,24,4,40,5,41],[655,24,5,41,5,42],[733,28,7,45,3,46],[815,28,10,46,1,47],[901,26,9,43,4,44],[991,26,3,44,11,45],[1085,26,3,41,13,42],[1156,26,17,42,0,0],[1258,28,17,46,0,0],[1364,28,4,47,14,48],[1474,28,6,45,14,46],[1588,28,8,47,13,48],[1706,28,19,46,4,47]];
export const QR_ALIGNMENT_CENTERS = [[],[6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46],[6,28,50],[6,30,54],[6,32,58],[6,34,62],[6,26,46,66],[6,26,48,70],[6,26,50,74],[6,30,54,78],[6,30,56,82],[6,30,58,86],[6,34,62,90],[6,28,50,72,94],[6,26,50,74,98],[6,30,54,78,102],[6,28,54,80,106],[6,32,58,84,110],[6,30,58,86,114]];
export const QR_FORMAT_M_MASKS = [0x5412,0x5125,0x5e7c,0x5b4b,0x45f9,0x40ce,0x4f97,0x4aa0];
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
{
  let value=1;
  for(let i=0;i<255;i++){EXP[i]=value;LOG[value]=i;value<<=1;if(value&0x100)value^=0x11d;}
  for(let i=255;i<512;i++)EXP[i]=EXP[i-255];
}
function gfMul(a: number, b: number): number {return a===0||b===0?0:EXP[LOG[a]+LOG[b]];}
function rsDivisor(degree: number): number[] {
  let result=[1];
  for(let i=0;i<degree;i++){
    const next=new Array(result.length+1).fill(0);
    for(let j=0;j<result.length;j++){next[j]^=result[j];next[j+1]^=gfMul(result[j],EXP[i]);}
    result=next;
  }
  return result;
}
function rsRemainder(data: number[], degree: number): number[] {
  const divisor=rsDivisor(degree), result=new Array(degree).fill(0);
  for(const byte of data){
    const factor=byte^(result.shift() ?? 0);result.push(0);
    for(let i=0;i<degree;i++)result[i]^=gfMul(divisor[i+1],factor);
  }
  return result;
}
function appendBits(bits: number[], value: number, length: number): void {for(let i=length-1;i>=0;i--)bits.push((value>>>i)&1);}
function bchRemainder(value: number, poly: number): number {let v=value;const degree=31-Math.clz32(poly);while((31-Math.clz32(v))>=degree)v^=poly<<((31-Math.clz32(v))-degree);return v;}
export function formatInformation(mask: number): number {
  const data=mask;return ((data<<10)|bchRemainder(data<<10,0x537))^0x5412;
}
export function versionInformation(version: number): number {
  return (version<<12)|bchRemainder(version<<12,0x1f25);
}
function maskBit(mask: number, x: number, y: number): boolean {
  switch(mask){
    case 0:return (x+y)%2===0;
    case 1:return y%2===0;
    case 2:return x%3===0;
    case 3:return (x+y)%3===0;
    case 4:return (Math.floor(y/2)+Math.floor(x/3))%2===0;
    case 5:return (x*y)%2+(x*y)%3===0;
    case 6:return ((x*y)%2+(x*y)%3)%2===0;
    default:return ((x+y)%2+(x*y)%3)%2===0;
  }
}
function penalty(matrix: boolean[][]): number {
  const n=matrix.length;let score=0;
  const linePenalty = (line: boolean[]): number => {
    let p=0,runColor=line[0],run=1;
    for(let i=1;i<line.length;i++){if(line[i]===runColor)run++;else{if(run>=5)p+=3+(run-5);runColor=line[i];run=1;}}
    if(run>=5)p+=3+(run-5);
    const s=line.map(v=>v?'1':'0').join('');
    for(let i=0;i<=s.length-11;i++){const part=s.slice(i,i+11);if(part==='00001011101'||part==='10111010000')p+=40;}
    return p;
  };
  for(let y=0;y<n;y++)score+=linePenalty(matrix[y]);
  for(let x=0;x<n;x++)score+=linePenalty(matrix.map(row=>row[x]));
  for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
    const v=matrix[y][x];if(matrix[y][x+1]===v&&matrix[y+1][x]===v&&matrix[y+1][x+1]===v)score+=3;
  }
  let dark=0;for(const row of matrix)for(const v of row)if(v)dark++;
  score+=Math.floor(Math.abs(dark*100/(n*n)-50)/5)*10;
  return score;
}
function buildMatrix(version: number, codewords: number[], remainderBits: number): QrCodeResult {
  const n=17+4*version;
  const modules=Array.from({length:n},()=>Array(n).fill(false));
  const functions=Array.from({length:n},()=>Array(n).fill(false));
  const set = (x: number, y: number, dark: boolean | number): void => {if(x>=0&&y>=0&&x<n&&y<n){modules[y][x]=!!dark;functions[y][x]=true;}};
  const finder = (cx: number, cy: number): void => {
    for(let dy=-1;dy<=7;dy++)for(let dx=-1;dx<=7;dx++){
      const x=cx+dx,y=cy+dy;if(x<0||y<0||x>=n||y>=n)continue;
      const inside=dx>=0&&dx<=6&&dy>=0&&dy<=6;
      const dark=inside&&(dx===0||dx===6||dy===0||dy===6||(dx>=2&&dx<=4&&dy>=2&&dy<=4));
      set(x,y,dark);
    }
  };
  // Finder patterns and separators must be reserved before alignment patterns.
  finder(0,0);finder(n-7,0);finder(0,n-7);
  // Alignment patterns overlap only the three finder-pattern regions.
  for(const cy of QR_ALIGNMENT_CENTERS[version-1])for(const cx of QR_ALIGNMENT_CENTERS[version-1]){
    if((cx<=8&&cy<=8)||(cx>=n-9&&cy<=8)||(cx<=8&&cy>=n-9))continue;
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)set(cx+dx,cy+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);
  }
  // Timing patterns are drawn after alignment patterns; shared modules agree.
  for(let i=8;i<n-8;i++){set(6,i,i%2===0);set(i,6,i%2===0);}
  const format = (mask: number): void => {
    const bits=formatInformation(mask);
    for(let i=0;i<=5;i++)set(8,i,Boolean((bits>>>i)&1));
    set(8,7,Boolean((bits>>>6)&1));set(8,8,Boolean((bits>>>7)&1));set(7,8,Boolean((bits>>>8)&1));
    for(let i=9;i<15;i++)set(14-i,8,Boolean((bits>>>i)&1));
    for(let i=0;i<8;i++)set(n-1-i,8,Boolean((bits>>>i)&1));
    for(let i=8;i<15;i++)set(8,n-15+i,Boolean((bits>>>i)&1));
    set(8,n-8,true);
  };
  if(version>=7){
    const bits=versionInformation(version);
    for(let i=0;i<18;i++){const bit=(bits>>>i)&1;const a=n-11+(i%3),b=Math.floor(i/3);set(a,b,bit);set(b,a,bit);}
  }
  format(0); // reserve both format-information areas before placing data bits
  const stream: number[] = [];
  for(const byte of codewords)appendBits(stream,byte,8);
  for(let i=0;i<remainderBits;i++)stream.push(0);
  let best: boolean[][] | null = null, bestPenalty = Infinity;
  for(let mask=0;mask<8;mask++){
    const candidate=modules.map(row=>row.slice());
    let bitIndex=0,up=true;
    for(let right=n-1;right>=1;right-=2){
      if(right===6)right=5;
      for(let vert=0;vert<n;vert++){
        const y=up?n-1-vert:vert;
        for(let j=0;j<2;j++){
          const x=right-j;if(functions[y][x])continue;
          const bit=bitIndex<stream.length?stream[bitIndex++]:0;
          candidate[y][x]=!!(bit ^ (maskBit(mask,x,y)?1:0));
        }
      }
      up=!up;
    }
    const saved=modules.map(row=>row.slice());
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)modules[y][x]=candidate[y][x];
    format(mask);
    const score=penalty(modules);
    if(score<bestPenalty){bestPenalty=score;best=modules.map(row=>row.slice());}
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)modules[y][x]=saved[y][x];
  }
  if (!best) throw new Error('QR matrix generation failed.');
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)modules[y][x]=best[y][x];
  return {version,size:n,modules};
}
export function encodeQrCode(text: string): QrCodeResult {
  if(typeof text!=='string'||text.length===0)throw new Error('Payload QR tidak boleh kosong.');
  const bytes=new TextEncoder().encode(text);
  if(bytes.length>1059)throw new Error('Payload QR melebihi batas 1.059 byte.');
  let version=0,capacity=0;
  for(let v=1;v<=26;v++){
    const row=QR_BLOCK_TABLE[v-1],data=row[2]*row[3]+row[4]*row[5];
    const countBits=v<=9?8:16;
    if(bytes.length<(1<<countBits)&&4+countBits+bytes.length*8<=data*8){version=v;capacity=data;break;}
  }
  if(!version)throw new Error('Payload QR tidak muat pada Version 26 ECC M.');
  const bits: number[] = [];appendBits(bits,0b0100,4);appendBits(bits,bytes.length,version<=9?8:16);
  for(const byte of bytes)appendBits(bits,byte,8);
  const maxBits=capacity*8;for(let i=0;i<Math.min(4,maxBits-bits.length);i++)bits.push(0);
  while(bits.length%8)bits.push(0);
  const data: number[] = [];for(let i=0;i<bits.length;i+=8){let value=0;for(let j=0;j<8;j++)value=(value<<1)|bits[i+j];data.push(value);}
  for(let pad=0;data.length<capacity;pad++)data.push(pad%2===0?0xec:0x11);
  const row=QR_BLOCK_TABLE[version-1],blocks: Array<{ data: number[]; ec: number[] }> = [];
  const groups=[[row[2],row[3]],[row[4],row[5]]];
  let offset=0;
  for(const [count,length] of groups)for(let i=0;i<count;i++){const chunk=data.slice(offset,offset+length);offset+=length;blocks.push({data:chunk,ec:rsRemainder(chunk,row[1])});}
  const interleaved: number[] = [];
  const maxData=Math.max(...blocks.map(b=>b.data.length));
  for(let i=0;i<maxData;i++)for(const block of blocks)if(i<block.data.length)interleaved.push(block.data[i]);
  for(let i=0;i<row[1];i++)for(const block of blocks)interleaved.push(block.ec[i]);
  const remainder=version===1?0:version<=6?7:version<=13?0:version<=20?3:4;
  return buildMatrix(version,interleaved,remainder);
}
