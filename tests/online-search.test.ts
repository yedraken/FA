import test from "node:test";
import assert from "node:assert/strict";
import { parseOpenIResponse, parseWellcomeResponse, parseWikimediaResponse, searchOnlineMedicalImages, type OnlineImageHit } from "../src/lib/media/onlineSearch";
import { commonsSearches, planSearch, rankForSearch } from "../src/lib/media/onlineRank";

const file = (pageid: number, title: string, more: { index?: number; topics?: string; about?: string; mime?: string } = {}) => ({
  pageid,
  title: `File:${title}`,
  ...(more.index ? { index: more.index } : {}),
  imageinfo: [
    {
      url: `https://upload.wikimedia.org/${pageid}.jpg`,
      thumburl: `https://upload.wikimedia.org/960px-${pageid}.jpg`,
      descriptionurl: `https://commons.wikimedia.org/wiki/${pageid}`,
      width: 900,
      height: 700,
      mime: more.mime ?? "image/jpeg",
      extmetadata: { Categories: { value: more.topics ?? "" }, ImageDescription: { value: more.about ?? "" }, LicenseShortName: { value: "CC BY 4.0" } },
    },
  ],
});
const pages = (...files: ReturnType<typeof file>[]) => ({ query: { pages: Object.fromEntries(files.map((f) => [f.pageid, f])) } });
const rank = (query: string, hits: OnlineImageHit[], kind?: Parameters<typeof planSearch>[1]) => rankForSearch(hits, planSearch(query, kind)).hits.map((h) => h.title);

test("Wikimedia results keep the search's own order, not the order of their page ids", () => {
  const hits = parseWikimediaResponse(pages(file(5, "Left cellulitis of leg.jpg", { index: 18 }), file(900, "Psoriasis on back.jpg", { index: 1 }), file(40, "Guttate psoriasis.jpg", { index: 3 })));
  assert.deepEqual(hits.map((h) => h.title), ["Psoriasis on back", "Guttate psoriasis", "Left cellulitis of leg"]);
});

test("a category offers other words instead of demanding all of them, and leaves out scanned books", () => {
  const [plain, radiology] = commonsSearches(planSearch("pneumothorax", "radiology"));
  assert.match(plain, /^pneumothorax filetype:bitmap\|drawing/);
  assert.match(radiology, /^pneumothorax "x-ray" OR pneumothorax CT OR /);
  assert.equal(commonsSearches(planSearch("nephron")).length, 1);
});

test("a search is read the way it was meant", () => {
  assert.deepEqual([planSearch("MI ecg").subject, planSearch("MI ecg").kind], ["myocardial infarction", "ecg"]);
  assert.deepEqual([planSearch("picture of a pneumothorax chest x-ray").subject, planSearch("pneumothorax chest x-ray").kind], ["pneumothorax", "radiology"]);
  assert.equal(planSearch("circle of willis").kind, undefined);
  // The chosen category wins over the words
  assert.equal(planSearch("lymphoma ct", "histology").kind, "histology");
});

test("the right kind of picture comes first; old book pages, foreign labels, animals and repeats come last", () => {
  const hits = parseWikimediaResponse(
    pages(
      file(1, "Studies in endocarditis (1911) (14757850846).jpg", { index: 1, topics: "Gross pathology" }),
      file(2, "Endocarditis horse aorta.jpg", { index: 2, topics: "Gross pathology" }),
      file(3, "Endocarditis ultrasound.jpg", { index: 3, topics: "Ultrasound images of endocarditis" }),
      file(4, "Endocarditis mitral valve.jpg", { index: 9, topics: "Gross pathology of endocarditis" }),
      file(5, "Endocarditis-es.jpg", { index: 4, topics: "Gross pathology" }),
    ),
  );
  const order = rank("endocarditis", hits, "pathology");
  assert.equal(order[0], "Endocarditis mitral valve");
  assert.ok(order.indexOf("Studies in endocarditis (1911) (14757850846)") !== 0 && order.at(-1) !== "Endocarditis mitral valve");

  const set = parseWikimediaResponse(pages(...[1, 2, 3, 4, 5].map((n) => file(n, `Endocarditis ${n}.jpg`, { index: n })), file(9, "Vegetation in endocarditis.jpg", { index: 30 })));
  assert.equal(rank("endocarditis", set).indexOf("Vegetation in endocarditis"), 2, "two of a set, then something else");
});

test("nothing off the subject gets in, however well a source rates it", () => {
  const flowers = parseWellcomeResponse({ results: [{ id: "w", source: { title: "Melilotus officinalis (Common melilot), also known as sweet clover" }, locations: [{ url: "https://iiif.wellcomecollection.org/image/B1/info.json", license: { id: "cc-by" } }] }] });
  assert.deepEqual(rank("atrial fibrillation", flowers), []);
});

test("Wellcome items still in copyright are left out", () => {
  const item = (id: string, license: string) => ({ id, source: { title: "Psoriasis on the tongue" }, locations: [{ url: `https://iiif.wellcomecollection.org/image/${id}/info.json`, license: { id: license } }] });
  assert.deepEqual(parseWellcomeResponse({ results: [item("a", "inc"), item("b", "cc-by")] }).map((h) => h.id), ["wc_b"]);
});

test("figures from one Open-i article are told apart and link to it", () => {
  const figure = (id: string) => ({ uid: "PMC8219779", pmcid: "8219779", title: "Pneumothorax on chest films", imgLarge: `/imgs/${id}.png`, ccLicense: "bync", image: { id, caption: "Chest film", modalityMajor: "x" } });
  const [a, b] = parseOpenIResponse({ list: [figure("Fig3"), figure("Fig4")] });
  assert.notEqual(a.id, b.id);
  assert.equal(a.pageUrl, "https://pmc.ncbi.nlm.nih.gov/articles/PMC8219779/#Fig3");
  assert.deepEqual([a.suggestedKind, a.license], ["radiology", "CC BY-NC"]);
});

/** Stands in for the network; answers are looked up by what the address contains. */
async function online<T>(answer: (url: URL) => unknown, run: () => Promise<T>): Promise<{ result: T; asked: URL[] }> {
  const real = globalThis.fetch;
  const asked: URL[] = [];
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input);
    asked.push(url);
    const body = answer(url);
    if (body === undefined) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(body));
  }) as typeof fetch;
  try {
    return { result: await run(), asked };
  } finally {
    globalThis.fetch = real;
  }
}
const isSearch = (url: URL) => url.searchParams.get("generator") === "search";

test("'search is currently too busy' is tried again instead of being shown as no results", async () => {
  let busy = 1;
  const { result } = await online(
    (url) => {
      if (url.host === "en.wikipedia.org") return { query: { search: [] } };
      if (url.host !== "commons.wikimedia.org") return { results: [], list: [] };
      return busy-- > 0 ? { error: { code: "cirrussearch-too-busy-error" } } : pages(...Array.from({ length: 14 }, (_, i) => file(i + 1, `Sarcoidosis view ${"abcdefghijklmn"[i]}.jpg`, { index: i + 1 })));
    },
    () => searchOnlineMedicalImages("sarcoidosis"),
  );
  assert.equal(result.hits.length, 14);

  const stuck = await online((url) => (url.host.includes("wiki") ? { error: { code: "cirrussearch-too-busy-error" } } : { results: [], list: [] }), () => searchOnlineMedicalImages("silicosis"));
  assert.match(stuck.result.note!, /busy right now/);
});

test("pictures from the Wikipedia article lead, with its captions, and a second name fills a thin search", async () => {
  const { result, asked } = await online(
    (url) => {
      if (url.pathname.includes("media-list")) return { items: [{ type: "image", title: "File:Lupusfoto.jpg", caption: { text: "Typical malar rash seen in lupus" } }] };
      if (url.host === "en.wikipedia.org") return { query: { search: [{ title: "Malar rash" }] } };
      if (url.host !== "commons.wikimedia.org") return { results: [], list: [] };
      if (!isSearch(url)) return pages(file(77, "Lupusfoto.jpg"));
      return url.searchParams.get("gsrsearch")!.startsWith("Malar rash") ? pages(file(78, "Malar rash on both cheeks.jpg", { index: 2 }), file(79, "Dermatomyositis14.jpg", { index: 1, about: "Dermatomyositis, with a malar rash" })) : pages();
    },
    () => searchOnlineMedicalImages("butterfly rash lupus"),
  );
  assert.deepEqual(result.hits.map((h) => h.title), ["Typical malar rash seen in lupus", "Malar rash on both cheeks"]);
  assert.equal(result.hits[0].article, "Malar rash");
  assert.ok(asked.some((u) => u.searchParams.get("gsrsearch")?.startsWith("Malar rash")));
});

test("a misspelling is corrected, and a source that can't be reached is not waited for again", async () => {
  const answer = (url: URL) => {
    if (url.host === "openi.nlm.nih.gov") return undefined;
    if (url.pathname.includes("media-list")) return { items: [] };
    if (url.host === "en.wikipedia.org") return { query: { search: [], searchinfo: url.searchParams.get("srsearch") === "psoraisis" ? { suggestion: "psoriasis" } : {} } };
    if (url.host !== "commons.wikimedia.org") return { results: [] };
    return url.searchParams.get("gsrsearch")!.startsWith("psoriasis") ? pages(...Array.from({ length: 12 }, (_, i) => file(i + 1, `Psoriasis ${"abcdefghijkl"[i]}.jpg`, { index: i + 1 }))) : pages();
  };
  const first = await online(answer, () => searchOnlineMedicalImages("psoraisis"));
  assert.equal(first.result.hits.length, 12);
  assert.match(first.result.note!, /Showing results for “psoriasis”/);
  const next = await online(answer, () => searchOnlineMedicalImages("psoriasis nail"));
  assert.ok(!next.asked.some((u) => u.host === "openi.nlm.nih.gov"));
});
