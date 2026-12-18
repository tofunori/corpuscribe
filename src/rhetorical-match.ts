// Unordered retrieval: the comparison order must not determine the precedent.
const indicators:Record<string,RegExp>={
 responsibility:/\b(?:authors?|assisted|language editing|responsibility|verified the scripts|software development)\b/i,
 caption:/\b(?:panels?|figures?|fig\.|indicated by|dashed lines|circles|colours?)\b/i,
 exception:/\b(?:except|excluding|other than|only|without)\b/i,
 rationale:/\b(?:to (?:quantify|determine|assess|test|compare|evaluate|examine)|so that|because|in order to)\b/i,
 contrast:/\b(?:despite|although|however|contrast|unlike|but|instead|both)\b/i,
 time:/\b(?:june|july|august|september|before|after|following|prior to|during|coincided)\b/i,
 uncertainty:/\b(?:may|might|could|likely|uncertain|credible|confidence)\b/i,
 diagnostic:/\b(?:diagnostics?|calibrated|chains?|convergence|residuals?|validation|posterior|predictive)\b/i,
 benchmark:/\b(?:maximum|minimum|threshold|limit|range|exceed|above|below)\b/i,
 scale:/\b(?:scale|prior|intercept|units?|denominator)\b/i,
 enumeration:/;[^;]+;|\b(?:variants|alternatives|options|specifications)\b/i
};
export function features(a:string,b:string){
 const text=a+" "+b;
 const tags=Object.keys(indicators).filter(k=>indicators[k].test(text));
 if(b){
  const n=(t:string)=>(t.match(/[.!?](?:\s|$)/g)||[]).length;
  if(n(a)!==n(b))tags.push("regroup");
 }
 return tags;
}
export function matching(tags:string[],other:string[]){
 if(tags.includes("responsibility")!==other.includes("responsibility"))return -1;
 const common=tags.filter(t=>other.includes(t));
 return common.length/Math.sqrt(Math.max(1,tags.length*other.length));
}
export function focus(a:string,b:string){
 const x=a.trim().split(/\s+/),y=b.trim().split(/\s+/);
 let i=0,j=0;
 while(i<Math.min(x.length,y.length)&&x[i]===y[i])i++;
 while(j<Math.min(x.length,y.length)-i&&x.at(-1-j)===y.at(-1-j))j++;
 const start=Math.max(0,i-12),end=Math.min(x.length,x.length-j+12);
 return (start?"… ":"")+x.slice(start,end).join(" ")+(end<x.length?" …":"");
}
