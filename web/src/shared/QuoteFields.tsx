import { cents, date, type Quote } from "./api";

type QuoteFieldsProps = {
  initial?: Partial<Quote>;
  zone: string;
  local?: boolean;
};
export function QuoteFields({ initial, zone, local }: QuoteFieldsProps) {
  const value = (v?: string) => (v ? (local ? v : date(v, zone, "input")) : "");
  return (
    <>
      <label>
        Total repair price (USD)
        <input
          name="price"
          type="number"
          step=".01"
          min=".01"
          defaultValue={initial?.price ? initial.price / 100 : ""}
          required
        />
      </label>
      <label>
        Drop-off · {zone}
        <input
          type="datetime-local"
          name="dropoff"
          defaultValue={value(initial?.dropoff)}
          required
        />
      </label>
      <label>
        Ready for pickup · {zone}
        <input
          type="datetime-local"
          name="pickup"
          defaultValue={value(initial?.pickup)}
          required
        />
      </label>
      <label>
        Conditions
        <textarea
          name="conditions"
          rows={2}
          maxLength={800}
          defaultValue={initial?.conditions}
        />
      </label>
    </>
  );
}

export function readQuote(data: FormData) {
  return {
    price: cents(data.get("price")),
    pickup: data.get("pickup"),
    dropoff: data.get("dropoff"),
    conditions: data.get("conditions"),
  };
}
