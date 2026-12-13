import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { PRODUCT_STATUSES, PRODUCT_STATUS_LABEL } from "@/lib/validation/commerce";
import { saveProduct } from "./actions";

export type ProductFormValues = {
  id?: string;
  name?: string;
  description?: string | null;
  category_id?: string | null;
  price_paise?: number;
  sku?: string | null;
  image_url?: string | null;
  prep_instructions?: string | null;
  status?: string;
};

export function ProductForm({ product, categories }: { product?: ProductFormValues; categories: { id: string; name: string }[] }) {
  return (
    <ActionForm action={saveProduct}>
      {product?.id ? <input type="hidden" name="id" value={product.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="name" label="Name"><Input defaultValue={product?.name ?? ""} /></Field>
        <Field name="price_rupees" label="Price (₹)" hint="Existing orders keep the price they were placed at.">
          <Input type="number" min={0} step="0.01" defaultValue={product?.price_paise != null ? product.price_paise / 100 : ""} />
        </Field>
        <Field name="category_id" label="Category">
          <NativeSelect defaultValue={product?.category_id ?? ""}>
            <option value="">Uncategorised</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </NativeSelect>
        </Field>
        <Field name="status" label="Status" hint="Only Active products can be ordered.">
          <NativeSelect defaultValue={product?.status ?? "draft"}>
            {PRODUCT_STATUSES.map((s) => <option key={s} value={s}>{PRODUCT_STATUS_LABEL[s]}</option>)}
          </NativeSelect>
        </Field>
        <Field name="sku" label="SKU (optional)"><Input defaultValue={product?.sku ?? ""} /></Field>
        <Field name="image_url" label="Image URL (optional)"><Input type="url" defaultValue={product?.image_url ?? ""} /></Field>
      </div>
      <Field name="description" label="Short description" hint="Shown to customers in the menu."><Textarea defaultValue={product?.description ?? ""} /></Field>
      <Field name="prep_instructions" label="Preparation instructions" hint="Shown to kitchen staff on order cards."><Textarea defaultValue={product?.prep_instructions ?? ""} /></Field>
      <SubmitButton className="self-start">{product?.id ? "Save product" : "Create product"}</SubmitButton>
    </ActionForm>
  );
}
