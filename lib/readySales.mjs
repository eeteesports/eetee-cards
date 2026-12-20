// Paid single-card merchandise only. Order totals also contain tax and shipping.
export function soldUnitUSD(order,line) {
 if(order.orderPaymentStatus!=='PAID'||order.cancelStatus?.cancelState!=='NONE_REQUESTED'||
    [...(order.paymentSummary?.refunds||[]),...(line.refunds||[])].some(r=>r.refundStatus!=='FAILED')||
    line.quantity!==1 || line.appliedPromotions?.length || Number(order.pricingSummary?.priceDiscount?.value)>0)return null
 const amount=line.lineItemCost
 return amount?.currency==='USD'&&Number.isFinite(+amount.value)&&+amount.value>0?+amount.value:null
}

// Read only item-level evidence. Keep order details and customer data out of Ready.
export async function sellerMarket(db,tables) {
 if(!tables)tables=new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r=>r.name))
 const sources=[]
 if(tables.has('marketplace_listing_drafts'))sources.push("SELECT json_extract(result,'$.itemId') AS id FROM marketplace_listing_drafts WHERE marketplace='ebay' AND status='published'")
 if(tables.has('ebay_cloud_listings'))sources.push("SELECT item_id AS id FROM ebay_cloud_listings")
 if(tables.has('listings'))sources.push("SELECT external_id AS id FROM listings WHERE lower(marketplace)='ebay'")
 const own=new Set(sources.length?(await db.execute(sources.join(' UNION ALL '))).rows.map(r=>String(r.id)).filter(id=>/^\d+$/.test(id)):[])
 const sales=[]
 if(tables.has('ebay_sales_workspace')){
  const {rows}=await db.execute(`SELECT l.value->>'$.item' item,l.value->>'$.title' title,
   l.value->>'$.soldUnitUSD' price,o.value->>'$.created' date
   FROM ebay_sales_workspace w,json_each(w.data,'$.orders') o,json_each(o.value,'$.lines') l
   WHERE w.id=1 AND o.value->>'$.payment'='PAID' AND o.value->>'$.cancellation'='NONE_REQUESTED'
   AND l.value->>'$.status'='sold' AND l.value->>'$.quantity'=1 AND l.value->>'$.copyCount'=1
   AND l.value->>'$.soldUnitUSD'>0 AND julianday(o.value->>'$.created')>=julianday('now','-90 days')`)
  for(const {item,title,price,date} of rows)if(/^\d{8,20}$/.test(item))
   sales.push({source:'sold',sellerSale:true,title,price,date,url:'https://www.ebay.com/itm/'+item})
 }
 return {own,sales}
}
