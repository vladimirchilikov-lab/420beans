import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ProductLD = require("../product-jsonld.js");

const PRODUCT = {
  id: "colombia-1",
  price: 1200,        // cents
  price_500: 2400,
  price_1000: 4800,
  image: "/images/coffee.jpg",
  category: "espresso",
  _bg: { name: "Колумбия", notes: "Млечен шоколад.", region: "Хуила", process: "Митно" },
  _en: { name: "Colombia", notes: "Milk chocolate.", region: "Huila", process: "Washed" },
  bg: { name: "Колумбия", notes: "Млечен шоколад." },
  en: { name: "Colombia", notes: "Milk chocolate." },
};

describe("Product JSON-LD", () => {
  it("emits schema.org Product with real name/description/image/price/priceCurrency/url", () => {
    const ld = ProductLD.build(PRODUCT, { origin: "https://420beans.vercel.app", locale: "bg", id: "colombia-1" });
    expect(ld["@context"]).toBe("https://schema.org");
    expect(ld["@type"]).toBe("Product");
    expect(ld.name).toBe("Колумбия");
    expect(ld.description).toBeTruthy();
    expect(ld.image).toEqual(["https://420beans.vercel.app/images/coffee.jpg"]);
    expect(ld.url).toBe("https://420beans.vercel.app/product.html?id=colombia-1");
    expect(ld.offers["@type"]).toBe("Offer");
    expect(ld.offers.price).toBe("12.00");       // cents → euros, real value
    expect(ld.offers.priceCurrency).toBe("EUR");
    expect(ld.offers.url).toBe(ld.url);
  });

  it("locale en picks English name/description", () => {
    const ld = ProductLD.build(PRODUCT, { origin: "https://x", locale: "en", id: "colombia-1" });
    expect(ld.name).toBe("Colombia");
    expect(ld.description).toContain("chocolate");
  });

  it("absolutizes relative images; keeps absolute images; omits missing image", () => {
    expect(ProductLD.build({ ...PRODUCT, image: "x.jpg" }, { origin: "https://x" }).image).toEqual(["https://x/x.jpg"]);
    expect(ProductLD.build({ ...PRODUCT, image: "https://cdn/x.jpg" }, { origin: "https://x" }).image).toEqual(["https://cdn/x.jpg"]);
    const noImg = ProductLD.build({ ...PRODUCT, image: "" }, { origin: "https://x" });
    expect(noImg.image).toBeUndefined();
  });

  it("never invents availability, brand, ratings, or price when absent", () => {
    const ld = ProductLD.build(PRODUCT, { origin: "https://x", id: "1" });
    expect(ld.offers.availability).toBeUndefined();
    expect(ld.brand).toBeUndefined();
    expect(ld.aggregateRating).toBeUndefined();
    expect(ld.review).toBeUndefined();
    const noPrice = ProductLD.build({ ...PRODUCT, price: 0 }, { origin: "https://x", id: "1" });
    expect(noPrice.offers).toBeUndefined();
    const noPrice2 = ProductLD.build({ ...PRODUCT, price: null }, { origin: "https://x", id: "1" });
    expect(noPrice2.offers).toBeUndefined();
  });

  it("includes availability only when the API provides it", () => {
    const ld = ProductLD.build({ ...PRODUCT, availability: "https://schema.org/InStock" }, { origin: "https://x", id: "1" });
    expect(ld.offers.availability).toBe("https://schema.org/InStock");
  });

  it("renders a list + JSON-safe output; XSS payloads stay inert string data", () => {
    const items = ProductLD.render(
      [{ ...PRODUCT, _bg: { name: "<script>alert(1)</script>" }, name: "<script>x</script>", description: "</script><img onerror=x>" }],
      { origin: "https://x", id: "x" }
    );
    expect(items[0].name).toBe("<script>alert(1)</script>");   // data, not markup
    const safe = ProductLD.jsonSafe(items);
    expect(safe).not.toContain("<script>");
    expect(safe).toContain("\\u003cscript\\u003e");
    expect(JSON.parse(safe)[0].name).toBe("<script>alert(1)</script>");
  });

  it("skips products with no name", () => {
    expect(ProductLD.render([{ id: "x" }], {})).toEqual([]);
  });
});
