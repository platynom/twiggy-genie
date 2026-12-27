// Real sign-up form, wrong password, log in, order once on a double click, Hindi replies, errors; desktop and phone. Mock provider, disposable accounts. How to run: scripts/browser/README.md
import crypto from 'node:crypto'; import { chromium } from 'playwright-core';
const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000'; let failed=0; const ok=(v,n,d='')=>{if(!v)failed++;console.log(`${v?'PASS':'FAIL'} ${n}${!v&&d?' · '+d:''}`);};
const b=await chromium.launch({executablePath:process.env.CHROME_PATH ?? '/usr/bin/google-chrome',args:['--no-sandbox']});
for(const [T,vp] of [['desktop',{width:1280,height:900}],['phone',{width:390,height:844}]]){
 const c=await b.newContext({viewport:vp}); const p=await c.newPage(); const errs=[],bad=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('response',r=>{if(r.status()>=500||(/\.(js|css|png|svg|woff2)/.test(r.url())&&r.status()>=400))bad.push(r.status()+' '+r.url())});
 await p.addInitScript(()=>addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent='nextjs-portal{display:none!important}';document.head.append(s)}));
 const email=`dummy-${crypto.randomBytes(4).toString('hex')}@example.test`, pw=crypto.randomBytes(9).toString('base64url');
 const fits=async n=>ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${T}: ${n} fits the screen`);
 await p.goto(BASE+'/signup'); await p.getByLabel('Email').waitFor(); await fits('sign-up');
 await p.getByLabel('Name',{exact:true}).fill('Dummy Tester'); await p.getByLabel('Email').fill(email); await p.getByLabel(/^Password/).first().fill(pw); await p.getByLabel('Delivery address').fill('1 Test Street');
 await p.locator('form button[type=submit]').click(); await p.waitForURL(u=>!u.pathname.includes('signup'),{timeout:30000}).catch(()=>{}); ok(!p.url().includes('signup'),`${T}: account created through the form`,p.url());
 await c.clearCookies(); await p.goto(BASE+'/chat'); await p.waitForURL(/login/,{timeout:20000}).catch(()=>{}); ok(/login/.test(p.url()),`${T}: signed-out visitor is sent to log in`);
 await p.getByLabel('Email').fill(email); await p.getByLabel(/^Password/).first().fill('wrong-'+pw); await p.locator('form button[type=submit]').click(); await p.waitForTimeout(2500); ok(/login/.test(p.url())&&await p.locator('[role=alert], .text-bad').count()>0,`${T}: wrong password is refused with a message`);
 await p.getByLabel(/^Password/).first().fill(pw); await p.locator('form button[type=submit]').click(); await p.waitForURL(u=>!u.pathname.includes('login'),{timeout:30000}).catch(()=>{}); ok(!p.url().includes('login'),`${T}: logged in`);
 await p.goto(BASE+'/chat'); const box=p.getByLabel('Message Genie'); await box.waitFor(); await p.waitForTimeout(1500); await fits('chat');
 await box.fill('Find a vegetarian dinner under ₹400'); await box.press('Enter'); const conf=p.getByRole('button',{name:/Confirm order/}); await conf.waitFor({timeout:40000}); ok(true,`${T}: preview with a confirm button`); await fits('preview');
 const orders=()=>p.evaluate(async()=>(await (await fetch('/api/orders')).json()).orders); ok((await orders()).length===0,`${T}: nothing ordered before confirming`);
 await conf.dblclick(); await p.waitForTimeout(6000); const o=await orders(); ok(o.length===1,`${T}: a double click places exactly one order`,String(o.length)); ok(await p.getByText(o[0]?.order_id??'none').count()>0,`${T}: the order is shown`);
 ok((await p.evaluate(async()=>(await (await fetch('/api/cart')).json()).items)).length===0,`${T}: cart is empty after ordering`);
 // Hindi and Hinglish replies as the live model returns them: layout and lists.
 await p.route('**/api/chat',r=>{const reply='**Sweet Corner 85** से आपके ऑर्डर का प्रीव्यू (लगभग 24 मिनट में):\n• **Masala Dosa (Large)** from Sweet Corner 85: ₹272, लगभग 24 मिनट\n• **Idli Sambar (Combo)** from Sweet Corner 85: ₹272, लगभग 24 मिनट\nऑर्डर करने के लिए **"हाँ"** लिखिए।';return r.fulfill({status:200,contentType:'text/event-stream',body:[{type:'text_delta',text:reply},{type:'done',reply,provider:'gemini',model:'x',toolCalls:0,inputTokens:0,outputTokens:0,estimatedCostUsd:0,latencyMs:5,state:{language:'hi'},traces:[]}].map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')});});
 await box.fill('पहले बिल दिखाओ'); await box.press('Enter'); await p.getByText('ऑर्डर करने के लिए').waitFor({timeout:15000}); ok(await p.locator('strong',{hasText:'Masala Dosa (Large)'}).count()>0&&!(await p.getByText('**Masala').count()),`${T}: Hindi reply and list render cleanly`); await fits('Hindi reply'); await p.unroute('**/api/chat');
 await p.route('**/api/chat',r=>r.fulfill({status:200,contentType:'text/event-stream',body:'data: '+JSON.stringify({type:'error',message:'Genie is busy right now. Please check your cart and try again in a few seconds.'})+'\n\n'}));
 await box.fill('hello'); await box.press('Enter'); await p.getByText('Genie is busy right now').waitFor({timeout:15000}); await p.waitForTimeout(500); ok(await box.isEnabled(),`${T}: after an error the chat can be used again`); await p.screenshot({path:`/tmp/twiggy-sj-${T}.png`}); await p.unroute('**/api/chat');
 for(const path of ['/','/profile','/connect']){await p.goto(BASE+path);await p.waitForTimeout(1200);await fits(path);}
 ok(!errs.length,`${T}: no page errors`,errs.join()); ok(!bad.length,`${T}: no failed files or server errors`,bad.join()); await c.close();}
await b.close(); console.log(failed?'FAILED '+failed:'ALL PASS'); process.exit(failed?1:0);
