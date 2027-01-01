import test from "node:test";
import assert from "node:assert/strict";
import { filterLocalSearchCatalog, groupCatalogCandidatesBySubject } from "./search-catalog";

const SAMPLE_DATA = {
  topics: [
    {
      topic_key: "sbi-po/english/adjectives",
      subject: "english",
      subject_label: "English",
      title: "Adjectives",
      l1_url: "https://example.com/english-l1.md",
      sessions_count: 2,
      parts_count: 4,
      est_tokens_k: 12,
    },
  ],
  packs: [
    {
      name: "all-distilled",
      title: "All Distilled Knowledge (All Subjects)",
      kind: "distilled",
      subject: "distilled",
      source_subject: "distilled",
      subject_label: "Distilled",
      topic_key: "",
      urls: ["https://example.com/distilled.md"],
      kb: 42.1,
      file_titles: ["Pattern Analysis: 1. RBI & Monetary Policy 224 Qs"],
    },
    {
      name: "english-adjectives-l1",
      title: "English -> Adjectives (L1 Cognitive Mastery)",
      kind: "topic_rollup",
      subject: "english",
      source_subject: "english",
      subject_label: "English",
      topic_key: "sbi-po/english/adjectives",
      urls: ["https://example.com/english-l1.md"],
      kb: 8,
    },
    {
      name: "document-bf3f-ch01-rbi-monetary-policy-224-qs",
      title: "General Awareness -> Banking & Insurance General Awareness Compendium -> 1. RBI & Monetary Policy 224 Qs",
      kind: "subtopic",
      subject: "general-awareness",
      source_subject: "general-awareness",
      subject_label: "General Awareness",
      topic_key: "sbi-po/general-awareness/banking-insurance-general-aware-d4c1",
      urls: [
        "https://example.com/ga-ch01-p1.md",
        "https://example.com/ga-ch01-p2.md",
      ],
      kb: 60.2,
      file_titles: ["Banking & Insurance General Awareness Compendium"],
    },
    {
      name: "document-bf3f-ch04-govt-schemes",
      title: "General Awareness -> Banking & Insurance General Awareness Compendium -> 4. Government Schemes & Initiatives",
      kind: "subtopic",
      subject: "general-awareness",
      source_subject: "general-awareness",
      subject_label: "General Awareness",
      topic_key: "sbi-po/general-awareness/banking-insurance-general-aware-d4c1",
      urls: ["https://example.com/ga-ch04-p1.md"],
      kb: 31.4,
    },
  ],
  mastery_docs: [
    {
      title: "English Mastery Sheet",
      subject: "english",
      topic_key: "sbi-po/english/adjectives",
      content: "Comparative degree traps",
    },
  ],
};

test("includes DATA.packs alongside topics and deduplicates identical L1 URLs", () => {
  const results = filterLocalSearchCatalog({
    data: SAMPLE_DATA,
    query: "",
    subject: "all-study",
    tokens: [],
  });
  const urls = results.map(r => r.url);
  assert.equal(urls.filter(u => u === "https://example.com/english-l1.md").length, 1);
  assert.ok(urls.includes("https://example.com/ga-ch01-p1.md"));
  assert.ok(urls.includes("https://example.com/ga-ch04-p1.md"));
  assert.ok(urls.includes("https://example.com/distilled.md"));
  assert.equal(results.every(r => r.score === 0), true);
  assert.equal(results.find(r => r.url === "https://example.com/english-l1.md")?.kind, "topic");
  const rbi = results.find(r => r.url === "https://example.com/ga-ch01-p1.md");
  assert.equal(rbi?.kind, "pack");
  assert.equal(rbi?.packName, "document-bf3f-ch01-rbi-monetary-policy-224-qs");
  assert.equal(rbi?.urls.length, 2);
});

test("groups pack candidates by subject label preserving order", () => {
  const results = filterLocalSearchCatalog({
    data: SAMPLE_DATA,
    query: "",
    subject: "all-study",
    tokens: [],
  }).filter(r => r.kind === "pack");
  const groups = groupCatalogCandidatesBySubject(results);
  assert.deepEqual(
    groups.map(g => [g.label, g.items.length]),
    [
      ["Distilled", 1],
      ["General Awareness", 2],
    ]
  );
});

test("filters strictly to General Awareness packs when subject is general-awareness", () => {
  const results = filterLocalSearchCatalog({
    data: SAMPLE_DATA,
    query: "",
    subject: "general-awareness",
    tokens: [],
  });
  assert.equal(results.length, 2);
  assert.ok(results.every(r => r.subject === "general-awareness"));
  assert.match(results[0].excerpt, /Parts: 2/);
  assert.match(results[0].excerpt, /~60 KB/);
});

test("ranks dedicated GA title match above distilled bundle file_titles match", () => {
  const results = filterLocalSearchCatalog({
    data: SAMPLE_DATA,
    query: "RBI",
    subject: "all-study",
    tokens: ["rbi"],
  });
  assert.equal(results.length, 2);
  assert.equal(results[0].url, "https://example.com/ga-ch01-p1.md");
  assert.equal(results[1].url, "https://example.com/distilled.md");
  assert.ok(results[0].score > results[1].score);
});

test("filters by topicKey and matches subject_label text", () => {
  const byLabel = filterLocalSearchCatalog({
    data: SAMPLE_DATA,
    query: "general awareness",
    subject: "all-study",
    tokens: ["general", "awareness"],
  });
  assert.equal(byLabel.length, 2);

  const byTopic = filterLocalSearchCatalog({
    data: SAMPLE_DATA,
    query: "",
    subject: "all-study",
    topicKey: "sbi-po/general-awareness/banking-insurance-general-aware-d4c1",
    tokens: [],
  });
  assert.equal(byTopic.length, 2);
});

test("propagates resumeUrls cleanly on topic and pack candidates", () => {
  const results = filterLocalSearchCatalog({
    data: {
      topics: [
        {
          topic_key: "sbi-po/quant/ratio",
          subject: "quant",
          subject_label: "Quant",
          title: "Ratio",
          l1_url: "https://example.com/ratio-l1.md",
          resume_urls: ["https://example.com/hot.md", "https://example.com/t1.md", "https://example.com/ratio-l1.md"],
        },
      ],
      packs: [
        {
          name: "ratio-pack",
          title: "Ratio Pack",
          subject: "quant",
          subject_label: "Quant",
          urls: ["https://example.com/ratio-p1.md"],
          resume_urls: ["https://example.com/hot.md", "https://example.com/ratio-p1.md", "https://example.com/ratio-l1.md"],
          kb: 10,
        },
      ],
    },
    query: "",
    subject: "all-study",
    tokens: [],
  });
  assert.deepEqual(results[0].resumeUrls, [
    "https://example.com/hot.md",
    "https://example.com/t1.md",
    "https://example.com/ratio-l1.md",
  ]);
  assert.deepEqual(results[1].resumeUrls, [
    "https://example.com/hot.md",
    "https://example.com/ratio-p1.md",
    "https://example.com/ratio-l1.md",
  ]);
});

