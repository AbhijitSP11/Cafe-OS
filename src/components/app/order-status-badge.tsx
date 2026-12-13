import { Badge } from "@/components/ui/badge";
import { ORDER_STATUS_LABEL, ORDER_STATUS_VARIANT, type OrderStatus } from "@/lib/orders";

export function OrderStatusBadge({ status }: { status: string }) {
  const s = status as OrderStatus;
  return <Badge variant={ORDER_STATUS_VARIANT[s] ?? "outline"}>{ORDER_STATUS_LABEL[s] ?? status}</Badge>;
}
