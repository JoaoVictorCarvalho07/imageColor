"use client";

import { useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { saveDiscountsAction } from "@/lib/galleryAdminActions";
import { parseBRLToCents } from "@/lib/format";
import { discountLabel } from "@/lib/pricing";
import type { DiscountKind, DiscountTier } from "@/lib/types";

interface DiscountRow {
  minQty: string;
  kind: DiscountKind;
  value: string;
}

function toRow(tier: DiscountTier): DiscountRow {
  return {
    minQty: String(tier.minQty),
    kind: tier.kind,
    value:
      tier.kind === "percent"
        ? String(tier.value)
        : (tier.value / 100).toFixed(2).replace(".", ","),
  };
}

function toTier(row: DiscountRow): DiscountTier {
  return {
    minQty: parseInt(row.minQty, 10) || 0,
    kind: row.kind,
    value: row.kind === "percent" ? parseInt(row.value, 10) || 0 : parseBRLToCents(row.value),
  };
}

function emptyRow(): DiscountRow {
  return { minQty: "", kind: "percent", value: "" };
}

function describe(tier: DiscountTier): string {
  return `A partir de ${tier.minQty} foto(s) paga(s): ${discountLabel(tier)} de desconto`;
}

export function DiscountEditor({
  galleryId,
  initial,
}: {
  galleryId: string;
  initial: DiscountTier[];
}) {
  const [rows, setRows] = useState<DiscountRow[]>(initial.map(toRow));
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function patch(i: number, p: Partial<DiscountRow>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...p } : r)));
  }

  function save() {
    setMsg(null);
    const kept = rows.filter((r) => r.minQty.trim() || r.value.trim());
    const tiers = kept.map(toTier);
    startTransition(async () => {
      const res = await saveDiscountsAction(galleryId, tiers);
      if (res.error) {
        setMsg({ ok: false, text: `Erro: ${res.error}` });
        return;
      }
      setRows([...tiers].sort((a, b) => a.minQty - b.minQty).map(toRow));
      setMsg({ ok: true, text: "Descontos salvos ✓" });
    });
  }

  return (
    <div>
      {rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nenhuma faixa. Sem faixas, as fotos pagas não têm desconto.
        </p>
      )}

      <div className="space-y-3">
        {rows.map((r, i) => {
          const tier = toTier(r);
          return (
            <div key={i} className="rounded-md border border-border bg-background p-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-12">
                <label className="flex items-center gap-2 text-sm text-muted-foreground sm:col-span-4">
                  A partir de
                  <input
                    value={r.minQty}
                    onChange={(e) => patch(i, { minQty: e.target.value })}
                    type="number"
                    min={1}
                    placeholder="10"
                    aria-label="A partir de quantas fotos pagas"
                    className="w-20 rounded-md border border-border bg-card px-2 py-2 text-sm text-foreground"
                  />
                  fotos
                </label>

                <select
                  aria-label="Tipo de desconto"
                  value={r.kind}
                  onChange={(e) => patch(i, { kind: e.target.value as DiscountKind, value: "" })}
                  className="rounded-md border border-border bg-card px-2 py-2 text-sm sm:col-span-3"
                >
                  <option value="percent">Porcentagem</option>
                  <option value="fixed">Valor fixo</option>
                </select>

                <div className="relative sm:col-span-4">
                  <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                    {r.kind === "percent" ? "%" : "R$"}
                  </span>
                  <input
                    value={r.value}
                    onChange={(e) => patch(i, { value: e.target.value })}
                    placeholder={r.kind === "percent" ? "10" : "0,00"}
                    inputMode={r.kind === "percent" ? "numeric" : "decimal"}
                    aria-label={r.kind === "percent" ? "Porcentagem de desconto" : "Valor do desconto"}
                    className="w-full rounded-md border border-border bg-card py-2 pl-8 pr-2 text-sm"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setRows((rs) => rs.filter((_, idx) => idx !== i))}
                  aria-label="Remover faixa"
                  className="flex items-center justify-center rounded-md border border-border text-muted-foreground hover:text-destructive sm:col-span-1"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              {tier.minQty > 0 && tier.value > 0 && (
                <p className="mt-1.5 text-xs text-muted-foreground">{describe(tier)}</p>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setRows((rs) => [...rs, emptyRow()])}
          className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-secondary"
        >
          <Plus className="h-4 w-4" /> Adicionar faixa
        </button>
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="rounded-md bg-accent px-5 py-2 text-sm uppercase tracking-wide text-accent-foreground hover:opacity-90 disabled:opacity-60"
        >
          {pending ? "Salvando…" : "Salvar descontos"}
        </button>
        {msg && (
          <span className={`text-sm ${msg.ok ? "text-accent" : "text-destructive"}`}>
            {msg.text}
          </span>
        )}
      </div>

      <p className="mt-3 text-xs text-muted-foreground">
        O desconto vale para as fotos pagas: as extras além da cota ou do pacote, e as fotos do
        plano avulso. Vale a maior faixa atingida. O valor fixo sai do total das fotos pagas. O
        plano completo e os vídeos não têm desconto.
      </p>
    </div>
  );
}
