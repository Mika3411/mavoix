import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deleteAbbreviation,
  formatTextSmart,
  formatTextSmartWithSelection,
  normalizeAbbreviationKey,
  normalizeTextFormatting,
  readAbbreviationEntries,
  readExportableAbbreviationDictionary,
  upsertCustomAbbreviation,
} from "./textFormatting";

function createMemoryLocalStorage() {
  const store = new Map<string, string>();

  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  } as Storage;
}

describe("text formatting", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes abbreviation keys", () => {
    expect(normalizeAbbreviationKey("  é TÉ  ")).toBe("ete");
  });

  it("expands final abbreviations when normalizing text", () => {
    expect(normalizeTextFormatting("bjr")).toBe("Bonjour");
    expect(normalizeTextFormatting("jtm")).toBe("Je t'aime");
  });

  it("expands an abbreviation only when its separator has just been added", () => {
    expect(
      formatTextSmartWithSelection("bjr ", 4, 4, { previousValue: "Bjr" }).text
    ).toBe("Bonjour ");
    expect(
      formatTextSmartWithSelection("bjr\n", 4, 4, { previousValue: "Bjr" }).text
    ).toBe("Bonjour\n");
    expect(
      formatTextSmartWithSelection("bjr,", 4, 4, { previousValue: "Bjr" }).text
    ).toBe("Bonjour,");
  });

  it("does not expand before an existing space, line break, or punctuation", () => {
    expect(
      formatTextSmartWithSelection("bjr ", 3, 3, { previousValue: " " }).text
    ).toBe("Bjr ");
    expect(
      formatTextSmartWithSelection("bjr\n", 3, 3, { previousValue: "\n" }).text
    ).toBe("Bjr\n");
    expect(
      formatTextSmartWithSelection("bjr,", 3, 3, { previousValue: "," }).text
    ).toBe("Bjr,");
  });

  it("fixes spacing around punctuation without requiring final expansion", () => {
    expect(formatTextSmart("bonjour,ca va?oui")).toBe("Bonjour, ça va ? Oui");
  });

  it("does not add spaces between consecutive punctuation marks", () => {
    expect(formatTextSmart("attends...quoi")).toBe("Attends... Quoi");
    expect(formatTextSmart("non!!!stop")).toBe("Non !!! Stop");
    expect(formatTextSmart("vrai!?oui")).toBe("Vrai !? Oui");
  });

  it("does not add spaces inside email or web addresses", () => {
    expect(formatTextSmart("thorez.m@hotmail.fr")).toBe("thorez.m@hotmail.fr");
    expect(formatTextSmart("https://www.blablabla.com")).toBe(
      "https://www.blablabla.com"
    );
    expect(formatTextSmart("mon mail:thorez.m@hotmail.fr,merci")).toBe(
      "Mon mail : thorez.m@hotmail.fr, merci"
    );
    expect(formatTextSmart("va sur https://www.blablabla.com,merci")).toBe(
      "Va sur https://www.blablabla.com, merci"
    );
    expect(formatTextSmart("site www.blablabla.com!ok")).toBe(
      "Site www.blablabla.com ! Ok"
    );
  });

  it("keeps the cursor near a middle edit when auto-spacing punctuation", () => {
    const result = formatTextSmartWithSelection("bonjour,ca va", 10);

    expect(result).toEqual({
      text: "Bonjour, ça va",
      selectionStart: 11,
      selectionEnd: 11,
    });
  });

  it("keeps the cursor after a full punctuation group", () => {
    const result = formatTextSmartWithSelection("salut!?ca", 7);

    expect(result).toEqual({
      text: "Salut !? Ca",
      selectionStart: 9,
      selectionEnd: 9,
    });
  });

  it("keeps the cursor in the middle after deleting words", () => {
    const result = formatTextSmartWithSelection("je veux merci", 8);

    expect(result).toEqual({
      text: "Je veux merci",
      selectionStart: 8,
      selectionEnd: 8,
    });
  });

  it("moves the cursor back when formatting removes a space before punctuation", () => {
    const result = formatTextSmartWithSelection("salut , ça", 6);

    expect(result).toEqual({
      text: "Salut, ça",
      selectionStart: 5,
      selectionEnd: 5,
    });
  });

  it("uses a custom plural after plural context words and numbers", () => {
    const localStorage = createMemoryLocalStorage();
    vi.stubGlobal("window", { localStorage } as Window);

    const saved = upsertCustomAbbreviation("chev", "cheval", "chevaux");

    expect(saved.pluralExpansion).toBe("chevaux");
    expect(normalizeTextFormatting("chev")).toBe("Cheval");
    expect(normalizeTextFormatting("mes chev")).toBe("Mes chevaux");
    expect(normalizeTextFormatting("les chev")).toBe("Les chevaux");
    expect(normalizeTextFormatting("tes chev")).toBe("Tes chevaux");
    expect(normalizeTextFormatting("ses chev")).toBe("Ses chevaux");
    expect(normalizeTextFormatting("des chev")).toBe("Des chevaux");
    expect(normalizeTextFormatting("ces chev")).toBe("Ces chevaux");
    expect(normalizeTextFormatting("nos chev")).toBe("Nos chevaux");
    expect(normalizeTextFormatting("vos chev")).toBe("Vos chevaux");
    expect(normalizeTextFormatting("leurs chev")).toBe("Leurs chevaux");
    expect(normalizeTextFormatting("aux chev")).toBe("Aux chevaux");
    expect(normalizeTextFormatting("quelques chev")).toBe("Quelques chevaux");
    expect(normalizeTextFormatting("plusieurs chev")).toBe("Plusieurs chevaux");
    expect(normalizeTextFormatting("tous chev")).toBe("Tous chevaux");
    expect(normalizeTextFormatting("toutes chev")).toBe("Toutes chevaux");
    expect(normalizeTextFormatting("deux chev")).toBe("Deux chevaux");
    expect(normalizeTextFormatting("dix chev")).toBe("Dix chevaux");
    expect(normalizeTextFormatting("1 chev")).toBe("1 chevaux");
    expect(normalizeTextFormatting("10 chev")).toBe("10 chevaux");
    expect(normalizeTextFormatting("21 chev")).toBe("21 chevaux");
    expect(normalizeTextFormatting("75 chev")).toBe("75 chevaux");
    expect(normalizeTextFormatting("vingt-deux chev")).toBe("Vingt-deux chevaux");
    expect(normalizeTextFormatting("vingt et un chev")).toBe("Vingt et un chevaux");
    expect(normalizeTextFormatting("vingt-et-un chev")).toBe("Vingt-et-un chevaux");
    expect(normalizeTextFormatting("soixante-douze chev")).toBe(
      "Soixante-douze chevaux"
    );
    expect(normalizeTextFormatting("un chev")).toBe("Un cheval");
    expect(normalizeTextFormatting("mon chev")).toBe("Mon cheval");
    expect(readAbbreviationEntries().find((entry) => entry.abbreviation === "chev"))
      .toMatchObject({
        abbreviation: "chev",
        expansion: "cheval",
        pluralExpansion: "chevaux",
      });
    expect(readExportableAbbreviationDictionary()).toMatchObject({
      custom: { chev: "cheval" },
      plurals: { chev: "chevaux" },
    });

    deleteAbbreviation("chev");

    expect(normalizeTextFormatting("mes chev")).toBe("Mes chev");
  });

  it("does not use a plural context rule when the plural field is empty", () => {
    const localStorage = createMemoryLocalStorage();
    vi.stubGlobal("window", { localStorage } as Window);

    const saved = upsertCustomAbbreviation("chev", "cheval", "");

    expect(saved.pluralExpansion).toBeUndefined();
    expect(normalizeTextFormatting("mes chev")).toBe("Mes cheval");
    expect(readExportableAbbreviationDictionary()).toMatchObject({
      custom: { chev: "cheval" },
      plurals: {},
    });
  });
});

describe("accent restoration while typing", () => {
  function typeChars(input: string) {
    let text = "";
    for (const ch of input) {
      const next = text + ch;
      text = formatTextSmartWithSelection(next, next.length, next.length, { previousValue: text }).text;
    }
    return text;
  }

  it("does not accent a word that is still being typed", () => {
    expect(typeChars("il est éteint ")).toBe("Il est éteint ");
    expect(typeChars("éteinte ")).toBe("éteinte ");
  });

  it("still restores accents once the word is finished", () => {
    expect(typeChars("il a ete malade ")).toBe("Il a été malade ");
    expect(normalizeTextFormatting("il a ete")).toBe("Il a été");
  });
});

describe("space before colon", () => {
  function typeChars(input: string) {
    let text = "";
    let cursor = 0;
    for (const ch of input) {
      const next = text.slice(0, cursor) + ch + text.slice(cursor);
      const result = formatTextSmartWithSelection(next, cursor + 1, cursor + 1, { previousValue: text });
      text = result.text;
      cursor = result.selectionStart;
    }
    return { text, cursor };
  }

  it("adds a space before a typed colon", () => {
    expect(typeChars("voici la liste: pain").text).toBe("Voici la liste : pain");
    expect(typeChars("voici la liste : pain").text).toBe("Voici la liste : pain");
    const typed = typeChars("note:");
    expect(typed.text).toBe("Note :");
    expect(typed.cursor).toBe(typed.text.length);
  });

  it("keeps the comma and full stop without a space before them", () => {
    expect(formatTextSmart("bonjour , ça va .")).toBe("Bonjour, ça va.");
  });
});

describe("french punctuation spacing", () => {
  it("adds a space before ; ! ? and :", () => {
    expect(formatTextSmart("attends; je viens")).toBe("Attends ; je viens");
    expect(formatTextSmart("tu viens? oui!")).toBe("Tu viens ? Oui !");
    expect(formatTextSmart("quoi?!")).toBe("Quoi ?!");
    expect(formatTextSmart("vraiment...?")).toBe("Vraiment... ?");
    expect(formatTextSmart("(vraiment?)")).toBe("(vraiment ?)");
  });

  it("adds spaces inside french quotes", () => {
    expect(formatTextSmart("il a dit «bonjour»")).toBe("Il a dit « bonjour »");
  });

  it("leaves times, numbers, addresses and smileys alone", () => {
    expect(formatTextSmart("il est 14:30")).toBe("Il est 14:30");
    expect(formatTextSmart("il fait 3,5 degrés")).toBe("Il fait 3,5 degrés");
    expect(formatTextSmart("va sur https://www.site.fr/page?id=3 merci")).toBe(
      "Va sur https://www.site.fr/page?id=3 merci"
    );
    expect(formatTextSmart("super ;)")).toBe("Super ;)");
    expect(formatTextSmart("trop bien :-)")).toBe("Trop bien :-)");
  });

  it("keeps a typed time glued while typing", () => {
    let text = "";
    for (const ch of "il est 14:30") {
      const next = text + ch;
      text = formatTextSmartWithSelection(next, next.length, next.length, { previousValue: text }).text;
    }
    expect(text).toBe("Il est 14:30");
  });
});

describe("typing an e-mail address", () => {
  function typeChars(input: string) {
    let text = "";
    for (const ch of input) {
      const next = text + ch;
      text = formatTextSmartWithSelection(next, next.length, next.length, { previousValue: text }).text;
    }
    return text;
  }

  it("keeps the address intact when typed letter by letter", () => {
    expect(typeChars("mail: a.b@site.fr!")).toBe("Mail : a.b@site.fr !");
    expect(typeChars("mon mail est jean.pierre.dupont@gmail.com merci")).toBe(
      "Mon mail est jean.pierre.dupont@gmail.com merci"
    );
    expect(typeChars("thorez.m@hotmail.fr")).toBe("thorez.m@hotmail.fr");
  });

  it("still spaces a normal sentence after a full stop", () => {
    expect(typeChars("fin.début")).toBe("Fin. Début");
  });
});

describe("abbreviations validated by brackets, quotes and symbols", () => {
  function typeChars(input: string) {
    let text = "";
    for (const ch of input) {
      const next = text + ch;
      text = formatTextSmartWithSelection(next, next.length, next.length, { previousValue: text }).text;
    }
    return text;
  }

  it("expands an abbreviation closed by a bracket, quote or symbol", () => {
    expect(typeChars('il a dit "bjr"')).toBe('Il a dit "bonjour"');
    expect(typeChars("test (bjr)")).toBe("Test (bonjour)");
    expect(typeChars("test [bjr]")).toBe("Test [bonjour]");
    expect(typeChars("test {bjr}")).toBe("Test {bonjour}");
    expect(typeChars("test <bjr>")).toBe("Test <bonjour>");
    expect(typeChars("a|bjr|")).toBe("A|bonjour|");
    expect(typeChars("dsl/")).toBe("Désolé/");
  });

  it("does not split words joined by an apostrophe or a hyphen", () => {
    expect(typeChars("dsl-")).toBe("Dsl-");
  });
});

describe("no spaces just inside brackets and quotes", () => {
  it("removes spaces after an opening and before a closing mark", () => {
    expect(formatTextSmart("test ( oui ) ok")).toBe("Test (oui) ok");
    expect(formatTextSmart("test [ a ] { b } < x > ok")).toBe("Test [a] {b} <x> ok");
    expect(formatTextSmart('il a dit " salut " et " merci "')).toBe('Il a dit "salut" et "merci"');
    expect(formatTextSmart("(vraiment ?)")).toBe("(vraiment ?)");
  });

  it("leaves comparisons alone", () => {
    expect(formatTextSmart("si a < b et x > y")).toBe("Si a < b et x > y");
  });
});