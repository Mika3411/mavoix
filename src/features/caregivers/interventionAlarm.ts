export class InterventionAlarm {
  busy = false;
  blockedUntil = 0;
  active = new Map<string,string>();
  constructor(private now = () => Date.now()) {}
  async click(key:string,start:()=>Promise<string>,finish:(id:string)=>Promise<void>) {
    if(this.busy || this.now()<this.blockedUntil)return;
    this.busy=true;
    try {
      const id=this.active.get(key);
      if(id){
        await finish(id);
        this.active.delete(key);
        this.blockedUntil=this.now()+3000;
      }else{
        const created=await start();
        if(!created)throw Error('L’appel ne contient pas d’identifiant d’intervention.');
        this.active.set(key,created);
      }
    }finally{this.busy=false;}
  }
}
