const SMALL=["nol","satu","dua","tiga","empat","lima","enam","tujuh","delapan","sembilan","sepuluh","sebelas"];
function words(n){
 if(n<12)return SMALL[n];
 if(n<20)return words(n-10)+" belas";
 if(n<100)return words(Math.floor(n/10))+" puluh"+(n%10?" "+words(n%10):"");
 if(n<200)return "seratus"+(n>100?" "+words(n-100):"");
 if(n<1000)return words(Math.floor(n/100))+" ratus"+(n%100?" "+words(n%100):"");
 if(n<2000)return "seribu"+(n>1000?" "+words(n-1000):"");
 if(n<1_000_000)return words(Math.floor(n/1000))+" ribu"+(n%1000?" "+words(n%1000):"");
 for(const [scale,label] of [[1e15,"kuadriliun"],[1e12,"triliun"],[1e9,"miliar"],[1e6,"juta"]]){
  if(n>=scale){const q=Math.floor(n/scale),r=n%scale;return words(q)+" "+label+(r?" "+words(r):"");}
 }
 return "";
}
export function terbilangRupiah(amount){
 const n=Number(amount);if(!Number.isFinite(n))return "Nol rupiah";
 const rounded=Math.round(Math.abs(n));if(!Number.isSafeInteger(rounded))return "Nol rupiah";
 const phrase=(n<0?"minus ":"")+words(rounded);
 return phrase.charAt(0).toUpperCase()+phrase.slice(1)+" rupiah";
}
