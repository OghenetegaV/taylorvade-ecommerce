// src/app/admin/products/[id]/edit/page.tsx
"use client";

import { useState, useEffect, useMemo, use } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft, ArrowRight, Save, Loader2, AlertCircle, CheckCircle2,
  Plus, Trash2, UploadCloud, Star, Film,
} from "lucide-react";
import Link from "next/link";
import {
  MEDIA_ACCEPT, uid, makeSku, uploadProductMedia, withPhotoPrimary,
} from "../../productForm";
import { sizesFor, detectSizeType, compareSizes, type SizeType } from "@/lib/sizes";
import { isVideoUrl, MAX_VIDEO_MB } from "@/lib/media";

interface Props { params: Promise<{ id: string }> }

// A variant row: `id` is set for variants already saved; `orders` > 0 means it
// has been bought, so it can't be removed (only set to 0 stock).
type SizeRow    = { id?: string; enabled: boolean; stock: string; sku: string; orders: number };
type ColorGroup = { key: string; label: string; hex: string; sizes: Record<string, SizeRow> };
type ImgEntry   = { key: string; id?: string; url: string; uploading: boolean; isPrimary: boolean; video: boolean };

type LoadedVariant = {
  id: string; colorLabel: string; colorHex: string | null; size: string;
  sku: string; stockQuantity: number; _count?: { orderItems: number };
};

const emptyRow = (): SizeRow => ({ enabled: false, stock: "10", sku: "", orders: 0 });

function emptyColor(sizes: string[]): ColorGroup {
  return { key: uid(), label: "", hex: "#8B7355", sizes: Object.fromEntries(sizes.map(s => [s, emptyRow()])) };
}

function groupVariants(variants: LoadedVariant[], sizes: string[]): ColorGroup[] {
  const groups = new Map<string, ColorGroup>();
  for (const v of variants) {
    let g = groups.get(v.colorLabel);
    if (!g) {
      g = { ...emptyColor(sizes), label: v.colorLabel, hex: v.colorHex || "#8B7355" };
      groups.set(v.colorLabel, g);
    }
    g.sizes[v.size] = {
      id: v.id, enabled: true, stock: String(v.stockQuantity), sku: v.sku, orders: v._count?.orderItems ?? 0,
    };
  }
  return [...groups.values()];
}

const inputClass = `w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm
  text-slate-800 placeholder:text-slate-400 outline-none
  focus:border-blue-400 focus:ring-2 focus:ring-blue-100 transition-all`;
const textareaClass = `${inputClass} resize-none`;
const labelClass = "block text-xs font-semibold text-slate-600 mb-1.5";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 md:p-6">
      <h3 className="text-sm font-bold text-slate-900 mb-4 pb-3 border-b border-slate-100">
        {title}
      </h3>
      {children}
    </div>
  );
}

export default function EditProductPage({ params }: Props) {
  const { id } = use(params);
  const router  = useRouter();

  const [loading,  setLoading]  = useState(true);
  const [saving,   setSaving]   = useState(false);
  const [status,   setStatus]   = useState<"idle"|"success"|"error">("idle");
  const [errMsg,   setErrMsg]   = useState("");

  // Form fields
  const [name,            setName]            = useState("");
  const [type,            setType]            = useState("");
  const [description,     setDescription]     = useState("");
  const [editorNotes,     setEditorNotes]     = useState("");
  const [sizeFit,         setSizeFit]         = useState("");
  const [deliveryReturns, setDeliveryReturns] = useState("");
  const [basePrice,       setBasePrice]       = useState("");
  const [genders,         setGenders]         = useState<string[]>(["UNISEX"]);
  const [categoryIds,     setCategoryIds]     = useState<string[]>([]);
  const [categories,      setCategories]      = useState<{ id: string; name: string; gender: string }[]>([]);

  function toggleGender(value: string) {
    setGenders(prev => {
      const next = prev.includes(value) ? prev.filter(g => g !== value) : [...prev, value];
      setCategoryIds(ids => ids.filter(id => {
        const cat = categories.find(c => c.id === id);
        return cat ? next.includes(cat.gender) : true;
      }));
      return next;
    });
  }

  function toggleCategory(id: string) {
    setCategoryIds(prev => prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]);
  }
  const [isNew,           setIsNew]           = useState(false);
  const [isFeatured,      setIsFeatured]      = useState(false);
  const [isPublished,     setIsPublished]     = useState(false);

  // Variants & images
  const [sizeType,    setSizeType]    = useState<SizeType>("clothing");
  const [colors,      setColors]      = useState<ColorGroup[]>([]);
  // Sizes shown: the list for this product type, plus any size already ticked
  // (e.g. "One Size", or clothing sizes after switching to shoes) so nothing
  // gets dropped on save without the admin seeing it.
  const sizeOptions = useMemo(() => {
    const base = sizesFor(sizeType);
    const ticked = colors.flatMap(c => Object.entries(c.sizes).filter(([, r]) => r.enabled).map(([s]) => s));
    return [...base, ...[...new Set(ticked)].filter(s => !base.includes(s)).sort(compareSizes)];
  }, [sizeType, colors]);
  const [images,      setImages]      = useState<ImgEntry[]>([]);
  const [dragOver,    setDragOver]    = useState(false);
  const [urlInput,    setUrlInput]    = useState("");

  // ── Colour / size helpers ──────────────────────────────────────────
  function updateColor(key: string, patch: Partial<Pick<ColorGroup, "label" | "hex">>) {
    setColors(prev => prev.map(c => c.key === key ? { ...c, ...patch } : c));
  }
  function toggleSize(key: string, size: string) {
    const row = colors.find(c => c.key === key)?.sizes[size];
    if (row?.enabled && row.orders > 0) {
      alert(`This size has been ordered before, so it can't be removed. Set its stock to 0 to stop selling it.`);
      return;
    }
    setColors(prev => prev.map(c => {
      if (c.key !== key) return c;
      const cur = c.sizes[size] ?? emptyRow();
      const enabled = !cur.enabled;
      return { ...c, sizes: { ...c.sizes, [size]: {
        ...cur, enabled, sku: enabled && !cur.sku ? makeSku(name, c.label, size) : cur.sku,
      } } };
    }));
  }
  function setSizeField(key: string, size: string, field: "stock" | "sku", value: string) {
    setColors(prev => prev.map(c =>
      c.key === key ? { ...c, sizes: { ...c.sizes, [size]: { ...c.sizes[size], [field]: value } } } : c
    ));
  }
  function removeColor(key: string) {
    const group = colors.find(c => c.key === key);
    if (!group) return;
    if (Object.values(group.sizes).some(r => r.enabled && r.orders > 0)) {
      alert(`"${group.label}" has sizes that have been ordered, so it can't be removed. Set their stock to 0 instead.`);
      return;
    }
    if (Object.values(group.sizes).some(r => r.id) &&
        !confirm(`Remove the colour "${group.label}" and all its sizes? This happens when you click Save Changes.`)) return;
    setColors(prev => prev.filter(c => c.key !== key));
  }

  // ── Image helpers ──────────────────────────────────────────────────
  async function uploadFiles(files: FileList | File[]) {
    const media = Array.from(files).filter(f => f.type.startsWith("image/") || f.type.startsWith("video/"));
    for (const file of media) {
      const key = uid();
      const video = file.type.startsWith("video/");
      setImages(prev => withPhotoPrimary([...prev, { key, url: "", uploading: true, isPrimary: false, video }]));
      try {
        const url = await uploadProductMedia(file);
        setImages(prev => prev.map(img => img.key === key ? { ...img, url, uploading: false } : img));
      } catch (e) {
        setImages(prev => withPhotoPrimary(prev.filter(img => img.key !== key)));
        alert(e instanceof Error && e.message !== "Failed to fetch" ? e.message : "Upload failed — check your connection");
      }
    }
  }
  function addUrlImage() {
    const url = urlInput.trim();
    if (!url) return;
    setImages(prev => withPhotoPrimary([...prev, { key: uid(), url, uploading: false, isPrimary: false, video: isVideoUrl(url) }]));
    setUrlInput("");
  }
  function removeImage(key: string) {
    setImages(prev => withPhotoPrimary(prev.filter(img => img.key !== key)));
  }
  function setPrimary(key: string) {
    setImages(prev => prev.map(img => ({ ...img, isPrimary: img.key === key })));
  }
  function moveImage(key: string, dir: -1 | 1) {
    setImages(prev => {
      const i = prev.findIndex(img => img.key === key);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  // Load product
  useEffect(() => {
    fetch(`/api/admin/products/${id}`)
      .then(r => r.json())
      .then(d => {
        if (!d.success) { setErrMsg("Product not found"); return; }
        const p = d.data;
        setName(p.name ?? "");
        setType(p.type ?? "");
        setDescription(p.description ?? "");
        setEditorNotes(p.editorNotes ?? "");
        setSizeFit(p.sizeFit ?? "");
        setDeliveryReturns(p.deliveryReturns ?? "");
        setBasePrice(String(p.basePrice ?? ""));
        setGenders(p.genders?.length ? p.genders : ["UNISEX"]);
        setCategoryIds((p.categories ?? []).map((c: { id: string }) => c.id));
        setIsNew(p.isNew ?? false);
        setIsFeatured(p.isFeatured ?? false);
        setIsPublished(p.isPublished ?? false);

        const variants: LoadedVariant[] = p.variants ?? [];
        const t = detectSizeType(variants.map(v => v.size));
        setSizeType(t);
        const sizes = sizesFor(t);
        setColors(variants.length ? groupVariants(variants, sizes) : [emptyColor(sizes)]);
        setImages(withPhotoPrimary((p.images ?? []).map((img: { id: string; url: string; isPrimary: boolean }) => ({
          key: img.id, id: img.id, url: img.url, uploading: false, isPrimary: img.isPrimary, video: isVideoUrl(img.url),
        }))));
      })
      .catch(() => setErrMsg("Failed to load product"))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    fetch("/api/admin/categories").then(r => r.json()).then(d => {
      if (d.success) setCategories(d.data);
    });
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !type.trim() || !basePrice) {
      setErrMsg("Name, type and price are required."); return;
    }

    // Variants: every colour needs a name and at least one size with a SKU.
    if (colors.length === 0) { setErrMsg("Add at least one colour."); return; }
    for (const c of colors) {
      if (!c.label.trim()) { setErrMsg("Every colour needs a name."); return; }
      const on = sizeOptions.filter(sz => c.sizes[sz]?.enabled);
      if (on.length === 0) { setErrMsg(`Select at least one size for "${c.label}".`); return; }
      for (const sz of on) {
        if (!c.sizes[sz].sku.trim()) { setErrMsg(`SKU missing for ${c.label} / ${sz}.`); return; }
      }
    }
    const labels = colors.map(c => c.label.trim().toLowerCase());
    if (new Set(labels).size !== labels.length) { setErrMsg("Two colours have the same name — merge them or rename one."); return; }
    if (!images.some(i => !i.video))   { setErrMsg("Add at least one photo — the main image can't be a video."); return; }
    if (images.some(i => i.uploading)) { setErrMsg("Wait for uploads to finish."); return; }

    const variants = colors.flatMap(c =>
      sizeOptions.filter(sz => c.sizes[sz]?.enabled).map(sz => ({
        id:            c.sizes[sz].id,
        colorLabel:    c.label.trim(),
        colorHex:      c.hex,
        size:          sz,
        sku:           c.sizes[sz].sku.trim(),
        stockQuantity: c.sizes[sz].stock || "0",
      }))
    );
    const imagePayload = images.map(img => ({ id: img.id, url: img.url, isPrimary: img.isPrimary }));

    setSaving(true);
    setErrMsg("");
    setStatus("idle");

    const res = await fetch(`/api/admin/products/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name, type, description, editorNotes, sizeFit, deliveryReturns,
        basePrice: parseFloat(basePrice),
        genders, categoryIds, isNew, isFeatured, isPublished,
        variants, images: imagePayload,
      }),
    });
    const data = await res.json();
    setSaving(false);

    if (data.success) {
      setStatus("success");
      setTimeout(() => router.push("/admin/products"), 1200);
    } else {
      setStatus("error");
      setErrMsg(data.error ?? "Failed to update product.");
    }
  }

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <div className="flex flex-col items-center gap-3">
        <div className="w-7 h-7 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-slate-500">Loading product…</p>
      </div>
    </div>
  );

  return (
    <div className="max-w-3xl mx-auto space-y-5">

      {/* Back link */}
      <Link href="/admin/products"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500
          hover:text-slate-800 transition-colors">
        <ArrowLeft className="w-4 h-4" />
        Back to Products
      </Link>

      {/* Status banners */}
      {status === "success" && (
        <div className="flex items-center gap-3 bg-emerald-50 border border-emerald-200
          rounded-xl px-4 py-3 text-sm text-emerald-700">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          Product updated — redirecting…
        </div>
      )}
      {(status === "error" || errMsg) && (
        <div className="flex items-center gap-3 bg-red-50 border border-red-200
          rounded-xl px-4 py-3 text-sm text-red-700">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          {errMsg}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-4">

        {/* Basic info */}
        <Section title="Basic Information">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Product Name <span className="text-red-500">*</span></label>
              <input type="text" value={name} onChange={e => setName(e.target.value)}
                required placeholder="e.g. Salim" className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Product Type <span className="text-red-500">*</span></label>
              <input type="text" value={type} onChange={e => setType(e.target.value)}
                required placeholder="e.g. Contrast Raglan Shirt" className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Base Price (₦) <span className="text-red-500">*</span></label>
              <input type="number" value={basePrice} onChange={e => setBasePrice(e.target.value)}
                required min="0" step="0.01" placeholder="e.g. 45000" className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Gender</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { value: "MEN",    label: "Men"    },
                  { value: "WOMEN",  label: "Women"  },
                  { value: "UNISEX", label: "Unisex" },
                ].map(g => (
                  <button key={g.value} type="button"
                    onClick={() => toggleGender(g.value)}
                    className={`py-2.5 rounded-xl text-sm font-semibold border transition-all ${
                      genders.includes(g.value)
                        ? "bg-blue-600 text-white border-blue-600 shadow-sm shadow-blue-500/25"
                        : "bg-white text-slate-600 border-slate-200 hover:border-blue-300"
                    }`}>
                    {g.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="mt-4">
            <label className={labelClass}>Categories</label>
            {categories.filter(c => genders.includes(c.gender)).length === 0 ? (
              <p className="text-xs text-slate-400 py-1.5">
                No categories yet for the selected gender(s) — add one from{" "}
                <Link href="/admin/products/new" className="underline">New Product</Link>.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {categories.filter(c => genders.includes(c.gender)).map(c => {
                  const selected = categoryIds.includes(c.id);
                  return (
                    <button key={c.id} type="button" onClick={() => toggleCategory(c.id)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all ${
                        selected
                          ? "bg-blue-600 text-white border-blue-600 shadow-sm shadow-blue-500/25"
                          : "bg-white text-slate-600 border-slate-200 hover:border-blue-300"
                      }`}>
                      {c.name}
                      <span className={`ml-1 text-[10.5px] uppercase ${
                        selected ? "text-blue-200" : "text-slate-400"
                      }`}>{c.gender}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="mt-4">
            <label className={labelClass}>Short Description</label>
            <textarea value={description} onChange={e => setDescription(e.target.value)}
              rows={2} placeholder="Brief product description…" className={textareaClass} />
          </div>
        </Section>

        {/* Status */}
        <Section title="Status & Labels">
          <div className="flex flex-wrap gap-5">
            {[
              { label: "Published (visible on store)", val: isPublished, set: setIsPublished },
              { label: "New In badge",                 val: isNew,       set: setIsNew       },
              { label: "Featured",                     val: isFeatured,  set: setIsFeatured  },
            ].map(({ label, val, set }) => (
              <label key={label} className="flex items-center gap-2.5 cursor-pointer group">
                <div className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                  val ? "bg-blue-600 border-blue-600" : "border-slate-300 group-hover:border-blue-400"
                }`}>
                  {val && <svg viewBox="0 0 10 10" className="w-2.5 h-2.5" fill="none">
                    <path d="M1.5 5L4 7.5L8.5 2.5" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>}
                </div>
                <input type="checkbox" checked={val} onChange={e => set(e.target.checked)} className="sr-only" />
                <span className="text-sm text-slate-700">{label}</span>
              </label>
            ))}
          </div>
        </Section>

        {/* Product page content */}
        <Section title="Product Page Content">
          <div className="space-y-4">
            <div>
              <label className={labelClass}>Editor&apos;s Notes</label>
              <textarea value={editorNotes} onChange={e => setEditorNotes(e.target.value)} rows={4}
                placeholder="Detailed product description for the product page accordion…"
                className={textareaClass} />
            </div>
            <div>
              <label className={labelClass}>Size &amp; Fit</label>
              <textarea value={sizeFit} onChange={e => setSizeFit(e.target.value)} rows={3}
                placeholder="Model measurements and sizing guidance…"
                className={textareaClass} />
            </div>
            <div>
              <label className={labelClass}>Delivery &amp; Returns</label>
              <textarea value={deliveryReturns} onChange={e => setDeliveryReturns(e.target.value)} rows={3}
                placeholder="Shipping and returns policy…"
                className={textareaClass} />
            </div>
          </div>
        </Section>

        {/* Colours & sizes */}
        <Section title="Colours & Sizes">
          <p className="text-xs text-slate-500 -mt-1 mb-4">
            Tick a size to add it, untick to remove it. Sizes that have been ordered before can&apos;t be
            removed — set their stock to 0 instead. Changes apply when you click Save Changes.
          </p>
          <div className="mb-4">
            <p className={labelClass}>What kind of item is this?</p>
            <div className="inline-flex rounded-xl border border-slate-200 p-1 bg-slate-50">
              {([["clothing", "Clothing · XS–XXL"], ["shoes", "Shoes · EU 37–48"]] as const).map(([v, label]) => (
                <button key={v} type="button" onClick={() => setSizeType(v)}
                  className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
                    sizeType === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"
                  }`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-4">
            {colors.map(color => {
              const enabledSizes = sizeOptions.filter(sz => color.sizes[sz]?.enabled);
              return (
                <div key={color.key} className="border border-slate-200 rounded-2xl p-4 space-y-4">
                  <div className="flex items-center gap-3">
                    <label className="relative cursor-pointer flex-shrink-0" title="Pick colour">
                      <input type="color" value={color.hex}
                        onChange={e => updateColor(color.key, { hex: e.target.value })}
                        className="absolute inset-0 opacity-0 cursor-pointer" />
                      <span className="block w-10 h-10 rounded-xl border-2 border-white shadow-md"
                        style={{ backgroundColor: color.hex }} />
                    </label>
                    <input type="text" value={color.label}
                      onChange={e => updateColor(color.key, { label: e.target.value })}
                      placeholder="Colour name, e.g. Brown/Cream"
                      className={`${inputClass} flex-1`} />
                    <button type="button" onClick={() => removeColor(color.key)} title="Remove colour"
                      className="p-2 rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 transition-all">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-6 gap-2">
                    {sizeOptions.map(sz => {
                      const on = !!color.sizes[sz]?.enabled;
                      return (
                        <button key={sz} type="button" onClick={() => toggleSize(color.key, sz)}
                          className={`py-2 rounded-xl text-xs font-bold border transition-all ${
                            on
                              ? "bg-blue-600 text-white border-blue-600"
                              : "bg-white text-slate-500 border-slate-200 hover:border-blue-300"
                          }`}>
                          {sz}
                        </button>
                      );
                    })}
                  </div>

                  {enabledSizes.length > 0 && (
                    <div className="space-y-2">
                      <div className="hidden sm:grid grid-cols-[44px_1fr_90px] gap-2 px-1">
                        <p className="text-[11.5px] font-semibold text-slate-400 uppercase">Size</p>
                        <p className="text-[11.5px] font-semibold text-slate-400 uppercase">SKU</p>
                        <p className="text-[11.5px] font-semibold text-slate-400 uppercase">Stock</p>
                      </div>
                      {enabledSizes.map(sz => {
                        const row = color.sizes[sz];
                        return (
                          <div key={sz} className="grid grid-cols-[44px_1fr_90px] gap-2 items-center">
                            <span className="text-xs font-bold text-slate-700 text-center bg-slate-100 rounded-lg py-2">
                              {sz}
                            </span>
                            <input type="text" value={row.sku}
                              onChange={e => setSizeField(color.key, sz, "sku", e.target.value)}
                              className={`${inputClass} !py-2 !text-xs font-mono`} />
                            <input type="number" min="0" value={row.stock}
                              onChange={e => setSizeField(color.key, sz, "stock", e.target.value)}
                              className={`${inputClass} !py-2 !text-xs text-center`} />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            <button type="button" onClick={() => setColors(prev => [...prev, emptyColor(sizeOptions)])}
              className="w-full flex items-center justify-center gap-2 border-2 border-dashed
                border-slate-200 rounded-2xl py-3.5 text-sm font-semibold text-slate-500
                hover:border-blue-300 hover:text-blue-600 transition-all">
              <Plus className="w-4 h-4" /> Add Another Colour
            </button>
          </div>
        </Section>

        {/* Images */}
        <Section title="Photos & Videos">
          <p className="text-xs text-slate-500 -mt-1 mb-4">
            Star the main photo — it&apos;s the thumbnail shown in the shop, so it must be a photo.
            Use the arrows to change the order on the product page.
          </p>
          <div className="space-y-4">
            {images.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                {images.map((img, i) => (
                  <div key={img.key} className="relative group rounded-xl overflow-hidden
                    border border-slate-200 bg-slate-50" style={{ aspectRatio: "2/3" }}>
                    {img.uploading ? (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <Loader2 className="w-5 h-5 text-blue-500 animate-spin" />
                      </div>
                    ) : (
                      <>
                        {img.video ? (
                          <>
                            <video src={img.url} muted loop playsInline autoPlay
                              className="w-full h-full object-cover object-top" />
                            <span className="absolute top-1.5 left-1.5 flex items-center gap-1 px-1.5 py-1 rounded-lg
                              bg-black/60 text-white text-[10.5px] font-semibold">
                              <Film className="w-3 h-3" /> Video
                            </span>
                          </>
                        ) : (
                          <>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={img.url} alt="" className="w-full h-full object-cover object-top" />
                            <button type="button" onClick={() => setPrimary(img.key)}
                              className={`absolute top-1.5 left-1.5 p-1.5 rounded-lg transition-all ${
                                img.isPrimary ? "bg-amber-400 text-white" : "bg-black/50 text-white hover:bg-amber-400"
                              }`}
                              title={img.isPrimary ? "Main photo" : "Set as main photo"}>
                              <Star className="w-3.5 h-3.5" fill={img.isPrimary ? "currentColor" : "none"} />
                            </button>
                          </>
                        )}
                        <button type="button" onClick={() => removeImage(img.key)} title="Remove image"
                          className="absolute top-1.5 right-1.5 p-1.5 rounded-lg bg-black/50 text-white
                            hover:bg-red-500 transition-all">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <div className="absolute bottom-1.5 inset-x-1.5 flex justify-between">
                          <button type="button" onClick={() => moveImage(img.key, -1)} disabled={i === 0}
                            title="Move earlier"
                            className="p-1.5 rounded-lg bg-black/50 text-white hover:bg-black/70 disabled:opacity-0 transition-all">
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                          <button type="button" onClick={() => moveImage(img.key, 1)} disabled={i === images.length - 1}
                            title="Move later"
                            className="p-1.5 rounded-lg bg-black/50 text-white hover:bg-black/70 disabled:opacity-0 transition-all">
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            <label
              onDragOver={e => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={e => {
                e.preventDefault(); setDragOver(false);
                if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files);
              }}
              className={`flex flex-col items-center justify-center gap-2 border-2 border-dashed
                rounded-2xl py-8 cursor-pointer transition-all ${
                dragOver ? "border-blue-400 bg-blue-50" : "border-slate-200 hover:border-blue-300 hover:bg-slate-50"
              }`}>
              <div className="w-11 h-11 rounded-2xl bg-blue-100 flex items-center justify-center">
                <UploadCloud className="w-5 h-5 text-blue-600" />
              </div>
              <p className="text-sm font-semibold text-slate-700">
                Add photos or videos — drop here or <span className="text-blue-600">browse</span>
              </p>
              <p className="text-xs text-slate-400">
                Photos: PNG, JPG, WEBP under 5MB · Videos: MP4, MOV, WEBM under {MAX_VIDEO_MB}MB
              </p>
              <input type="file" accept={MEDIA_ACCEPT} multiple className="hidden"
                onChange={e => { if (e.target.files?.length) uploadFiles(e.target.files); e.target.value = ""; }} />
            </label>

            <div className="flex gap-2">
              <input type="text" value={urlInput} onChange={e => setUrlInput(e.target.value)}
                onKeyDown={e => e.key === "Enter" && (e.preventDefault(), addUrlImage())}
                placeholder="…or paste an image URL"
                className={`${inputClass} flex-1`} />
              <button type="button" onClick={addUrlImage} disabled={!urlInput.trim()}
                className="px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold
                  hover:bg-slate-700 transition-colors disabled:opacity-40">
                Add
              </button>
            </div>
          </div>
        </Section>

        {/* Submit */}
        <div className="flex items-center gap-3 pb-8">
          <button type="submit" disabled={saving}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white
              font-semibold text-sm px-6 py-2.5 rounded-xl transition-colors shadow-sm
              shadow-blue-500/25 disabled:opacity-60">
            {saving
              ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</>
              : <><Save className="w-4 h-4" /> Save Changes</>}
          </button>
          <Link href="/admin/products"
            className="text-sm font-medium text-slate-500 hover:text-slate-700 transition-colors px-4 py-2.5">
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
