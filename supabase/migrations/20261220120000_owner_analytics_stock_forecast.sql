CREATE OR REPLACE FUNCTION public.owner_insights_forecast_v1(
  p_tenant_id uuid,
  p_days integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
WITH params AS (
  SELECT p_tenant_id AS tenant_id,
         LEAST(90, GREATEST(7, COALESCE(p_days, 30))) AS days,
         pg_catalog.now() - (LEAST(90, GREATEST(7, COALESCE(p_days, 30)))::text || ' days')::pg_catalog.interval AS since_at
),
sales AS (
  SELECT ti.product_id,
         pg_catalog.sum(ti.qty)::numeric AS gross_qty,
         pg_catalog.sum(ti.subtotal)::numeric AS gross_revenue,
         pg_catalog.sum(ti.cost_price_snapshot * ti.qty)::numeric AS gross_cost
  FROM public.transactions t
  JOIN public.transaction_items ti ON ti.transaction_id = t.id
  JOIN params p ON p.tenant_id = t.tenant_id
  WHERE t.voided_at IS NULL AND t.created_at >= p.since_at
  GROUP BY ti.product_id
),
returns AS (
  SELECT cri.product_id,
         pg_catalog.sum(cri.qty)::numeric AS returned_qty,
         pg_catalog.sum(cri.refund_subtotal)::numeric AS returned_revenue,
         pg_catalog.sum(cri.cost_price_snapshot * cri.qty)::numeric AS returned_cost
  FROM public.customer_returns cr
  JOIN public.customer_return_items cri ON cri.return_id = cr.id
  JOIN public.transactions tx ON tx.id = cr.transaction_id AND tx.tenant_id = cr.tenant_id
  JOIN params p ON p.tenant_id = cr.tenant_id
  WHERE cr.tenant_id = p.tenant_id
    AND tx.voided_at IS NULL
    AND cr.created_at >= p.since_at
  GROUP BY cri.product_id
),
stock AS (
  SELECT ls.product_id, pg_catalog.sum(ls.quantity)::bigint AS total_stock
  FROM public.location_stocks ls
  JOIN params p ON p.tenant_id = ls.tenant_id
  GROUP BY ls.product_id
),
pending AS (
  SELECT spi.product_id,
         pg_catalog.sum(GREATEST(spi.qty_base - spi.qty_received_base, 0))::bigint AS incoming_qty
  FROM public.stock_purchases sp
  JOIN public.stock_purchase_items spi ON spi.purchase_id = sp.id
  JOIN params p ON p.tenant_id = sp.tenant_id
  WHERE sp.status IN ('ORDERED', 'PARTIAL')
  GROUP BY spi.product_id
),
product_metrics AS (
  SELECT pr.id, pr.name, pr.sku, pr.base_unit, pr.cost_price, pr.min_stock,
         COALESCE(st.total_stock, 0)::bigint AS total_stock,
         COALESCE(pd.incoming_qty, 0)::bigint AS incoming_qty,
         COALESCE(sa.gross_qty, 0) - COALESCE(rt.returned_qty, 0) AS net_qty_sold,
         COALESCE(sa.gross_revenue, 0) - COALESCE(rt.returned_revenue, 0) AS net_revenue,
         COALESCE(sa.gross_cost, 0) - COALESCE(rt.returned_cost, 0) AS net_cogs
  FROM public.products pr
  JOIN params p ON p.tenant_id = pr.tenant_id
  LEFT JOIN sales sa ON sa.product_id = pr.id
  LEFT JOIN returns rt ON rt.product_id = pr.id
  LEFT JOIN stock st ON st.product_id = pr.id
  LEFT JOIN pending pd ON pd.product_id = pr.id
  WHERE pr.is_active = true
),
top_margin AS (
  SELECT COALESCE(pg_catalog.jsonb_agg(x.row_data ORDER BY x.gross_profit DESC), '[]'::pg_catalog.jsonb) AS rows
  FROM (
    SELECT pg_catalog.jsonb_build_object(
      'product_id', id, 'name', name, 'sku', sku, 'net_qty_sold', net_qty_sold,
      'net_revenue', net_revenue, 'net_cogs', net_cogs,
      'gross_profit', net_revenue - net_cogs,
      'margin_percent', CASE WHEN net_revenue > 0 THEN pg_catalog.round(((net_revenue-net_cogs)/net_revenue)*100,2) ELSE 0 END
    ) AS row_data, net_revenue-net_cogs AS gross_profit
    FROM product_metrics WHERE net_qty_sold > 0
    ORDER BY CASE WHEN net_revenue > 0 THEN (net_revenue-net_cogs)/net_revenue ELSE 0 END DESC, net_revenue-net_cogs DESC LIMIT 10
  ) x
),
top_revenue AS (
  SELECT COALESCE(pg_catalog.jsonb_agg(x.row_data ORDER BY x.net_revenue DESC), '[]'::pg_catalog.jsonb) AS rows
  FROM (
    SELECT pg_catalog.jsonb_build_object(
      'product_id', id, 'name', name, 'sku', sku, 'net_qty_sold', net_qty_sold,
      'net_revenue', net_revenue, 'net_cogs', net_cogs,
      'gross_profit', net_revenue-net_cogs,
      'margin_percent', CASE WHEN net_revenue > 0 THEN pg_catalog.round(((net_revenue-net_cogs)/net_revenue)*100,2) ELSE 0 END
    ) AS row_data, net_revenue
    FROM product_metrics WHERE net_qty_sold > 0
    ORDER BY net_revenue DESC LIMIT 10
  ) x
),
slow_stock AS (
  SELECT COALESCE(pg_catalog.jsonb_agg(x.row_data ORDER BY x.capital_locked DESC), '[]'::pg_catalog.jsonb) AS rows
  FROM (
    SELECT pg_catalog.jsonb_build_object(
      'product_id', id, 'name', name, 'sku', sku, 'total_stock', total_stock,
      'net_qty_sold', net_qty_sold, 'cost_price', cost_price,
      'capital_locked', total_stock * cost_price
    ) AS row_data, total_stock * cost_price AS capital_locked
    FROM product_metrics
    WHERE total_stock > 0 AND net_qty_sold <= 1
    ORDER BY total_stock * cost_price DESC LIMIT 50
  ) x
),
forecast AS (
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'product_id', id, 'name', name, 'sku', sku, 'base_unit', base_unit,
      'total_stock', total_stock, 'incoming_qty', incoming_qty,
      'net_qty_sold', net_qty_sold,
      'avg_daily_sold', pg_catalog.round(GREATEST(0, net_qty_sold / (SELECT days FROM params)), 3),
      'days_of_stock', CASE WHEN net_qty_sold > 0 THEN pg_catalog.round(total_stock / (net_qty_sold / (SELECT days FROM params)), 1) ELSE NULL END,
      'suggested_min_stock', GREATEST(0, pg_catalog.ceil((net_qty_sold / (SELECT days FROM params)) * 7)),
      'suggested_order_qty', GREATEST(0, pg_catalog.ceil(GREATEST(0, net_qty_sold / (SELECT days FROM params)) * 21) - total_stock - incoming_qty),
      'urgency', CASE
        WHEN total_stock <= 0 AND net_qty_sold > 0 THEN 'Habis'
        WHEN net_qty_sold > 0 AND total_stock / (net_qty_sold / (SELECT days FROM params)) < 7 THEN 'Kritis'
        WHEN net_qty_sold > 0 AND total_stock / (net_qty_sold / (SELECT days FROM params)) < 14 THEN 'Pantau'
        WHEN net_qty_sold <= 1 THEN 'Lambat'
        ELSE 'Aman' END
    ) ORDER BY CASE
      WHEN total_stock <= 0 AND net_qty_sold > 0 THEN 0
      WHEN net_qty_sold > 0 AND total_stock / (net_qty_sold / (SELECT days FROM params)) < 7 THEN 1
      WHEN net_qty_sold > 0 AND total_stock / (net_qty_sold / (SELECT days FROM params)) < 14 THEN 2
      ELSE 3 END,
      net_qty_sold DESC
  ), '[]'::pg_catalog.jsonb) AS rows
  FROM product_metrics
),
return_totals AS (
  SELECT cr.transaction_id, cr.tenant_id, pg_catalog.sum(cr.total_refund)::numeric AS total_refund
  FROM public.customer_returns cr
  JOIN public.transactions tx ON tx.id = cr.transaction_id AND tx.tenant_id = cr.tenant_id
  JOIN params p ON p.tenant_id = cr.tenant_id
  WHERE cr.tenant_id = p.tenant_id AND tx.voided_at IS NULL AND cr.created_at >= p.since_at
  GROUP BY cr.transaction_id, cr.tenant_id
),
sales_performance AS (
  SELECT COALESCE(pg_catalog.jsonb_agg(row_data ORDER BY net_revenue DESC), '[]'::pg_catalog.jsonb) AS rows
  FROM (
    SELECT pg_catalog.jsonb_build_object('user_id', t.user_id, 'name', u.name,
      'net_revenue', pg_catalog.sum(t.total_amount - COALESCE(rt.total_refund, 0))) AS row_data,
      pg_catalog.sum(t.total_amount - COALESCE(rt.total_refund, 0)) AS net_revenue
    FROM public.transactions t
    JOIN public.users u ON u.id = t.user_id AND u.tenant_id = t.tenant_id
    JOIN params p ON p.tenant_id = t.tenant_id
    LEFT JOIN return_totals rt ON rt.transaction_id = t.id AND rt.tenant_id = t.tenant_id
    WHERE t.voided_at IS NULL AND t.created_at >= p.since_at AND u.role = 'SALES'
    GROUP BY t.user_id, u.name ORDER BY pg_catalog.sum(t.total_amount - COALESCE(rt.total_refund, 0)) DESC LIMIT 20
  ) x
),
store_performance AS (
  SELECT COALESCE(pg_catalog.jsonb_agg(row_data ORDER BY net_revenue DESC), '[]'::pg_catalog.jsonb) AS rows
  FROM (
    SELECT pg_catalog.jsonb_build_object('location_id', l.id, 'name', l.name,
      'net_revenue', pg_catalog.sum(t.total_amount - COALESCE(rt.total_refund, 0))) AS row_data,
      pg_catalog.sum(t.total_amount - COALESCE(rt.total_refund, 0)) AS net_revenue
    FROM public.transactions t
    JOIN public.locations l ON l.id = t.location_id AND l.tenant_id = t.tenant_id
    JOIN params p ON p.tenant_id = t.tenant_id
    LEFT JOIN return_totals rt ON rt.transaction_id = t.id AND rt.tenant_id = t.tenant_id
    WHERE t.voided_at IS NULL AND t.created_at >= p.since_at AND l.type <> 'SALES_AGENT'
    GROUP BY l.id, l.name ORDER BY pg_catalog.sum(t.total_amount - COALESCE(rt.total_refund, 0)) DESC LIMIT 20
  ) x
)
SELECT pg_catalog.jsonb_build_object(
  'days', (SELECT days FROM params),
  'top_margin', (SELECT rows FROM top_margin),
  'top_revenue', (SELECT rows FROM top_revenue),
  'slow_stock', (SELECT rows FROM slow_stock),
  'forecast', (SELECT rows FROM forecast),
  'sales_performance', (SELECT rows FROM sales_performance),
  'store_performance', (SELECT rows FROM store_performance)
);
$function$;

REVOKE ALL ON FUNCTION public.owner_insights_forecast_v1(uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.owner_insights_forecast_v1(uuid, integer) FROM anon;
REVOKE ALL ON FUNCTION public.owner_insights_forecast_v1(uuid, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.owner_insights_forecast_v1(uuid, integer) TO service_role;
