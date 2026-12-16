import assert from "node:assert/strict";

export async function checkSearchRequests(loadTsModule) {
  const guard = loadTsModule("src/lib/secretGuard.ts");
  const brain = loadTsModule("src/lib/jarvisBrain.ts", {
    "./assistant/screens": loadTsModule("src/lib/assistant/screens.ts", { "../secretGuard": guard }),
    "./secretGuard": guard,
    "./assistant/desktopTiming": {}, "./assistant/confirmation": {}, "./assistant/controlMatch": {},
    "./tauriApi": {}, "./skillPlaybooks": {},
  });
  const { parseDirectSiteSearch: search, missingSearchSite: missing, detectMultiStepTask: multi } = brain;
  for (const request of [
    "On my browser search for comet trails.",
    "In my browser, search for comet trails.",
    "Search in my browser for comet trails.",
    "Can you please search the web for comet trails?",
    "Search for comet trails online.",
    "Search for comet trails.",
  ]) {
    assert.deepEqual(search(request), {
      site: "Google", query: "comet trails", inferredSite: true, hasFollowUp: false,
    }, request);
    assert.equal(missing(request), null, request);
    assert.equal(multi(request), false, request);
  }
  for (const [request, site, query] of [
    ["On my browser search for plants on Amazon.", "Amazon", "plants"],
    ["Search my Gmail for the order receipt", "Gmail", "the order receipt"],
    ["Search for a cafe on Google Maps", "Google Maps", "a cafe"],
    ["Google for flower gardens", "Google", "flower gardens"],
    ["On YouTube, look up star charts", "YouTube", "star charts"],
    ["Search for gardening on Google for me", "Google", "gardening"],
  ]) {
    assert.deepEqual(search(request), { site, query, hasFollowUp: false }, request);
  }
  const compound = "On my browser search for comet trails and open the first result.";
  assert.equal(search(compound)?.query, "comet trails");
  assert.equal(search(compound)?.hasFollowUp, true);
  assert.equal(multi(compound), true);
  assert.equal(search("On my browser, search for calendar templates. Okay.")?.query, "calendar templates");
  assert.equal(search("Search Google for Okay.")?.query, "Okay");
  const literal = "Type search for calendar templates. Okay.";
  assert.equal(search(literal), null);
  assert.equal(brain.detectDesktopCommand(literal)?.req.text, "search for calendar templates. Okay.");

  for (const request of [
    "Can you search something on Google for me?",
    "Search for something on Google for me. Okay.",
    "Can you search something for me on Google?",
    "Google search", "Search Google", "Search for this", "Search for that.",
    "On my browser search for this page.", "Search the web for it.",
  ]) {
    assert.equal(search(request), null, request);
    assert.equal(missing(request), "Google", request);
    assert.equal(multi(request), false, request);
    assert.equal(brain.analyzeUserQuery(request).needsWebSearch, false, request);
  }

  const pending = { kind: "site_search", site: "YouTube", updatedAt: Date.now() };
  for (const answer of ["Search for comet trails.", "My search query is comet trails."]) {
    assert.deepEqual(search(answer, pending), {
      site: "YouTube", query: "comet trails", hasFollowUp: false, inferredSite: true,
    });
  }
  assert.equal(search("Search for comet trails on Bing", pending)?.site, "Bing");
  for (const change of [
    { updatedAt: Date.now() - 61_000 }, { query: "old" }, { targetApp: "browser" },
    { kind: "desktop_task" }, { site: "unknown.test" },
  ]) {
    assert.equal(search("My search query is comet trails", { ...pending, ...change }), null);
  }
  for (const request of [
    "No, thanks.", "Don't search Google for weather.", "Search for text on this page.",
    "Search for the invoice in Teams.", "Search for a file in Google Drive.",
    "Search the web for a number in Teams.", "On my browser search for a report on our website.",
    "On my browser search for a file on MyPortal.",
    "Search Google Drive for budget", "Type search for kittens on Google",
    "How do I search Google?", "Draft a note saying search for gardens on Google.",
  ]) {
    assert.equal(search(request, pending), null, request);
    assert.equal(missing(request, pending), null, request);
  }
  assert.equal(multi("Search for text on this page."), true);
  assert.equal(multi("Search for the invoice in Teams."), true);
  assert.equal(brain.analyzeUserQuery("Don't search Google for weather.").needsWebSearch, false);
  assert.equal(brain.analyzeUserQuery("Type search Google for weather.").needsWebSearch, false);
  for (const request of [
    "On my browser search for my clipboard.", "Search Google for [REDACTED_SECRET]",
    "Search the web for my calendar", "Search for my support ticket",
    "Search for my documents", "Search for the internal forecast", "Search for my invoice",
    "Search for my browser history", "Search for my account", "Search for this item",
  ]) {
    assert.equal(search(request), null, request);
    assert.equal(search(request, pending), null, request);
    assert.equal(brain.analyzeUserQuery(request).needsWebSearch, false, request);
  }
  for (const request of [
    "Hello. Can you open my SampleCo ticket for a Zoom meeting?",
    "Open my SampleCo ticket", "Find ticket 123 on Halo.",
  ]) {
    assert.equal(brain.needsTicketContext(request), true, request);
    assert.equal(search(request), null);
    assert.equal(brain.parseDirectSwitchIntent(request), null);
    assert.equal(brain.parseDirectWebAppIntent(request), null);
    assert.equal(brain.analyzeUserQuery(request).wantsOpenApp, null);
    assert.equal(brain.analyzeUserQuery(request).needsWebSearch, false);
  }
  assert.equal(brain.parseDirectSwitchIntent("go to my tickets"), "halo");
}
