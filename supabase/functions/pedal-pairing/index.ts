import { createHandler } from './core.js';

Deno.serve(createHandler(async (action: string, body: unknown, client: string) => {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const response = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/pedal_pairing_request`, {
    method:'POST', headers:{'Content-Type':'application/json',apikey:key,Authorization:`Bearer ${key}`},
    body:JSON.stringify({p_action:action,p_body:body,p_client:client}), signal:AbortSignal.timeout(12000),
  });
  if(!response.ok) throw Error('unavailable');
  return await response.json();
}));
