const $ = id => document.getElementById(id);
const money = paise => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(paise/100);
function element(tag,text) {
  const node=document.createElement(tag);
  node.textContent=text;
  return node;
}
function link(text,url) {
  const node=element("a",text);
  node.href=url;
  return node;
}
function photo(path,alt) {
  const img=document.createElement("img");
  img.alt=alt;
  img.src=path;
  img.onerror=()=>img.replaceWith(element("p","Image unavailable"));
  return img;
}
const sku=new URLSearchParams(location.search).get("sku") || "";
const accountPath="/login.html"+(sku?"?sku="+encodeURIComponent(sku):$("basket")?"?from=cart":"");
const accountLink=document.querySelector('nav a[href="/login.html"]');
if(accountLink)accountLink.href=accountPath;

async function api(path,method="GET",body,headers={}) {
  if(method!=="GET"){
    headers["X-CSRF-Token"]=(await api("/auth/csrf")).csrfToken;
    headers["Content-Type"]="application/json";
  }
  const r=await fetch("/api/v1"+path,{method,headers,body:JSON.stringify(body),signal:AbortSignal.timeout(path==="/checkout"?35000:10000)});
  if(r.status===401){
    location.assign(accountPath);
    throw new Error("Please sign in.");
  }
  const data=await r.json();
  if(data?.error?.code==="EMAIL_UNVERIFIED")location.assign(accountPath);
  if(!r.ok)throw new Error(data.error?.message || "Request failed.");
  return data;
}
async function run(task){
  $("status").textContent="Loading…";
  $("retry").hidden=true;
  document.querySelector("main").inert=true;
  try { $("status").textContent=await task() || ""; }
  catch(e){$("status").textContent=e.message;$("retry").hidden=false;}
  finally{document.querySelector("main").inert=false;}
}
let cursor=null;
let query;
async function list(more=false){
  if(!more){
    $("grid").replaceChildren();
    $("more").hidden=true;
    query=new URLSearchParams(new FormData($("filters")));
    for(const [key,value] of [...query]){
      if(!value.trim())query.delete(key);
      else if(key.endsWith("Price"))query.set(key,Math.round(Number(value)*100));
      else query.set(key,value.trim());
    }
  }
  if(more)query.set("cursor",cursor);
  const page=await api("/products?"+query);
  for(const p of page.items){
    const card=element("article","");
    const url="/product.html?sku="+encodeURIComponent(p.sku);
    const title=element("h2","");
    title.append(link(p.name,url));
    const specs=p.specifications;
    const summary=p.category==="audio"?specs.form_factor+" · "+specs.battery_hours+" h playback":
      specs.ram_gb+" GB RAM · "+(specs.storage_gb || specs.ssd_gb)+" GB storage";
    const preview=link("",url);
    preview.append(photo(p.image_url,p.name));
    card.append(preview,element("small",p.brand),title,element("p",summary),element("strong",money(p.price_paise)),link("View product",url));
    $("grid").append(card);
  }
  cursor=page.nextCursor;
  $("more").hidden=!cursor;
  return $("grid").children.length?"":"No products match. Try another filter or reset.";
}
function quantity(value,max=10){
  const input=document.createElement("input");
  Object.assign(input,{type:"number",min:1,max,value,required:true});
  input.setAttribute("aria-label","Quantity");
  return input;
}
async function detail(){
  const p=await api("/products/"+encodeURIComponent(sku));
  document.querySelector("h1").textContent=p.name;
  const panel=$("detail");
  const gallery=element("div","");
  gallery.append(photo(p.image_url,p.name));
  if(p.alternate_image_url!==p.image_url)gallery.append(photo(p.alternate_image_url,p.name+" alternate view"));
  const info=element("div","");
  const specs=element("ul","");
  for(const [key,val] of Object.entries(p.specifications))specs.append(element("li",key.replaceAll("_"," ")+" · "+val));
  const availability=p.quantity===null?"Availability unknown":p.quantity===0?"Out of stock":p.quantity+" available";
  const amount=quantity(1,Math.min(10,p.quantity||1));
  const add=element("button","Add to cart");
  add.disabled=!p.quantity;
  add.onclick=()=>{if(amount.reportValidity())run(async()=>{
    await api("/cart/"+encodeURIComponent(p.sku),"POST",{quantity:Number(amount.value)});
    location.assign("/cart.html");
  });};
  const actions=element("div","");
  actions.className="actions";
  actions.append(amount,add,link("View cart","/cart.html"));
  info.append(element("strong",money(p.price_paise)),element("p",availability),actions,element("p",p.description),specs);
  panel.replaceChildren(gallery,info);
  if(p.quantity===null)$("retry").hidden=false;
}
function renderCart(cart){
  document.querySelector("h1").textContent="Your cart";
  const panel=$("basket");
  panel.replaceChildren();
  for(const item of cart.items){
    const row=element("div","");
    row.className="row";
    const amount=quantity(item.quantity);
    amount.setAttribute("aria-label","Quantity for "+item.name);
    const save=element("button","Update");
    const remove=element("button","Remove");
    const path="/cart/"+encodeURIComponent(item.sku);
    save.onclick=()=>{if(amount.reportValidity())run(async()=>renderCart(await api(path,"PUT",{quantity:Number(amount.value)})));};
    remove.onclick=()=>run(async()=>renderCart(await api(path,"DELETE")));
    const product=link("","/product.html?sku="+encodeURIComponent(item.sku));
    product.append(photo(item.image_url,""),element("strong",item.name));
    const controls=element("div","");
    controls.className="actions";
    controls.append(amount,save,remove);
    row.append(product,element("span",money(item.price_paise)+" each"),controls,
      element("strong",money(Number(item.price_paise)*item.quantity)));
    panel.append(row);
  }
  const summary=element("div","");
  summary.className="row summary";
  panel.append(summary);
  summary.append(link("Continue shopping","/"),element("h2",cart.items.length?"Subtotal "+money(cart.subtotal_paise):"Your cart is empty"));
  if(cart.items.length){
    const pay=element("button","Proceed to checkout");
    pay.onclick=()=>run(()=>reviewCheckout(cart));
    summary.append(pay);
  }
}

function mockCheckout(orderId,amount){
  const dialog=element("dialog","");
  dialog.setAttribute("aria-label","Simulated payment");
  dialog.append(element("h2","Test payment · "+money(amount)),
    element("p","Order #"+orderId+" · No real money will be charged."));
  for(const [outcome,label] of [["success","Simulate success"],["failure","Simulate failure"],["cancel","Cancel order"]]){
    const button=element("button",label);
    button.onclick=()=>{
      dialog.close();
      run(async()=>{
        const cancel=outcome==="cancel";
        const result=cancel ? await api("/orders/"+orderId+"/cancel","POST",{}) :
          await api("/payments/mock","POST",{orderId,outcome});
        if($("basket"))renderCart(await api("/cart"));
        else await orders();
        if(cancel)return "Cancellation requested. Check Orders for updates.";
        return result.status==="PAID" ? "Order #"+orderId+" confirmed. Test payment successful." :
          "Test payment failed. Retry or cancel from Orders.";
      });
    };
    dialog.append(button);
  }
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  return "You can resume this test payment from Orders.";
}

async function reviewCheckout(cart){
  const {user}=await api("/auth/me");
  if(!user.email_verified){
    location.assign(accountPath);
    return;
  }
  document.querySelector("h1").textContent="Review your order";
  const review=element("form","");
  review.className="review";
  const address=element("textarea","");
  address.id="delivery-address";
  address.value=cart.checkoutAddress ?? user.address;
  address.readOnly=cart.checkoutAddress!=null;
  address.required=true;
  address.maxLength=500;
  address.rows=4;
  address.autocomplete="street-address";
  address.placeholder="House number, street, city, state and PIN code";
  const label=element("label","Delivery address");
  label.htmlFor=address.id;
  review.append(label,element("strong",user.name),address,
    element("small",address.readOnly?"Checkout already started. Use Orders to resume or cancel.":"Edits apply to this order only. Your saved address stays unchanged."));
  const summary=element("article","");
  summary.append(element("h2","Order summary"));
  for(const item of cart.items){
    const line=element("div","");
    line.className="review-item";
    line.append(photo(item.image_url,""),element("span",item.name+" × "+item.quantity),
      element("strong",money(Number(item.price_paise)*item.quantity)));
    summary.append(line);
  }
  const total=money(cart.subtotal_paise);
  const back=element("button","Edit cart");
  back.type="button";
  back.onclick=()=>run(load);
  const pay=element("button","Continue to payment");
  pay.type="submit";
  const actions=element("div","");
  actions.className="actions";
  actions.append(back,pay);
  summary.append(element("h2","Total "+total),element("p","Test payment only. No real charge or delivery."),actions);
  review.append(summary);
  address.oninput=()=>address.setCustomValidity("");
  review.onsubmit=event=>{
    event.preventDefault();
    if(!address.value.trim()){
      address.setCustomValidity("Enter a delivery address.");
      address.reportValidity();
      return;
    }
    run(()=>startCheckout(cart,address.value.trim()));
  };
  $("basket").replaceChildren(review);
  window.scrollTo(0,0);
}

async function startCheckout(cart,address){
  const body={revision:cart.revision,address};
  const headers={"Idempotency-Key":cart.checkoutKey};
  let order;
  try {
    order=await api("/checkout","POST",body,headers);
  } catch(error) {
    if(error.name!=="TimeoutError" && error.name!=="TypeError")throw error;
    $("status").textContent="Checking your existing checkout…";
    // A lost response may hide a committed order. Replay only the identical request.
    try {
      order=await api("/checkout","POST",body,headers);
    } catch(retryError) {
      if(retryError.name!=="TimeoutError" && retryError.name!=="TypeError")throw retryError;
      throw Error("Could not confirm checkout. Check Orders before trying again.");
    }
  }
  if(!order.payment)return "Order "+order.orderId+" · "+statusLabel(order.status);
  return openPayment(order);
}

function statusLabel(status){
  const labels={
    STOCK_PENDING:"Checking availability", STOCK_CONFIRMED:"Preparing payment",
    PAYMENT_PENDING:"Awaiting payment", PAID:"Payment received",
    CANCEL_PENDING:"Cancellation in progress", CANCELLED:"Cancelled",
    REJECTED:"Order could not be placed", REVIEW:"Order under review"
  };
  return labels[status] || "Checking order status";
}

async function openPayment(order){
  if(order.payment.mode==="mock")return mockCheckout(order.orderId,order.payment.amount);
  if(!window.Razorpay){
    await new Promise((resolve,reject)=>{
      const script=document.createElement("script");
      script.src="https://checkout.razorpay.com/v1/checkout.js";
      script.onload=resolve;
      script.onerror=()=>reject(new Error("Could not load test checkout. Please retry."));
      document.head.append(script);
    });
  }
  new window.Razorpay({...order.payment,name:"VoltCart Test Store",
    handler:response=>run(async()=>{
      const verified=await api("/payments/verify","POST",{orderId:order.orderId,
        razorpay_order_id:response.razorpay_order_id,razorpay_payment_id:response.razorpay_payment_id,
        razorpay_signature:response.razorpay_signature});
      if($("basket"))renderCart(await api("/cart"));
      else await orders();
      return "Order "+order.orderId+" · "+statusLabel(verified.status);
    }),
    modal:{ondismiss:()=>{$("status").textContent="Checking payment. You can resume this checkout.";}}
  }).open();
  return "Test checkout opened.";
}
let before=null, polls=0, timer;
async function orders(){
  clearTimeout(timer);
  const page=await api("/orders"+(before?"?before="+before:""));
  const panel=$("orders");
  panel.replaceChildren();
  for(const order of page.items){
    const row=element("article","");
    row.append(element("h2","Order "+order.id),element("p",new Date(order.created_at).toLocaleString()+" · "+money(order.total_paise)+" · "+statusLabel(order.status)));
    const details=element("details","");
    details.append(element("summary","Purchased items"));
    details.ontoggle=async()=>{
      if(!details.open || details.children.length>1)return;
      try{
        const data=await api("/orders/"+order.id);
        if(data.delivery_address)details.append(element("p","Delivery address: "+data.delivery_address));
        for(const item of data.items){
          const line=element("p","");
          line.className="actions";
          if(item.image_url)line.append(photo(item.image_url,""));
          line.append(element("span",item.product_name+" × "+item.quantity+" · "+money(item.unit_price_paise)+" each"));
          details.append(line);
        }
      }catch(e){$("status").textContent=e.message;}
    };
    row.append(details);
    if(order.can_resume){
      const resume=element("button",order.mock_pending?"Resume test payment":"Resume Razorpay payment");
      resume.onclick=()=>run(async()=>openPayment(await api("/orders/"+order.id+"/payment")));
      row.append(resume);
    }
    if(order.can_cancel){
      const cancel=element("button","Cancel order");
      cancel.onclick=()=>run(async()=>{await api("/orders/"+order.id+"/cancel","POST",{});await orders();});
      row.append(cancel);
    }
    panel.append(row);
  }
  $("older").hidden=!page.nextCursor;
  $("older").onclick=()=>{before=page.nextCursor;run(orders);};
  if(page.items.some(o=>o.status.includes("PENDING") || o.status==="STOCK_CONFIRMED") && polls++<15)
    timer=setTimeout(()=>run(orders),10000);
  return page.items.length?"":"You have no orders yet.";
}
const load=$("orders")?orders:$("grid")?()=>list():$("detail")?detail:async()=>renderCart(await api("/cart"));
if($("filters")){
  $("filters").onsubmit=e=>{e.preventDefault();run(load);};
  $("filters").onreset=()=>setTimeout(()=>run(load),0);
  $("more").onclick=()=>run(()=>list(true));
}
$("retry").onclick=()=>run(load);
run(load);
