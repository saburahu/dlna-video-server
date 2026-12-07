import {StringDecoder} from 'node:string_decoder';

/** Reassemble physical records. CR, LF and CRLF are delimiters, even across chunks. */
export class FfmpegLogLines {
 private readonly decoder=new StringDecoder('utf8');
 private pending='';
 private discard=false;
 private cr=false;

 constructor(private readonly receive:(line:string,complete:boolean)=>void,private readonly limit=65536){}

 push(chunk:Buffer){this.consume(this.decoder.write(chunk));}
 finish(){
  this.consume(this.decoder.end());
  if(this.pending&&!this.discard)this.receive(this.pending,false);
  this.pending='';
 }

 private consume(text:string){
  if(!text)return;
  let start=this.cr&&text[0]==='\n'?1:0;
  this.cr=false;
  for(let i=start;i<text.length;i++){
   if(text[i]!=='\r'&&text[i]!=='\n')continue;
   this.append(text.slice(start,i));
   if(this.discard)this.receive('',false);
   else if(this.pending)this.receive(this.pending,true);
   this.discard=false;
   this.pending='';
   if(text[i]==='\r'){
    if(text[i+1]==='\n')i++;
    else if(i===text.length-1)this.cr=true;
   }
   start=i+1;
  }
  this.append(text.slice(start));
 }

 private append(text:string){
  if(this.discard)return;
  if(this.pending.length+text.length>this.limit){this.pending='';this.discard=true;}
  else this.pending+=text;
 }
}
