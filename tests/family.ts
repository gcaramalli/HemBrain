import type { TreeInput } from "../src/lib/family-tree";

// A made-up family, for the tests. Hugo's direct line: 2 parents of 2, 3 grandparents of 4,
// 2 great-grandparents of 8, 4 of 16; Odette is the grandmother being interviewed.
export const MEMBERS = [
  { id: "10000000-0000-4000-8000-000000000001", name: "Hugo", birthdate: "1991-01-01", profile_id: "00000000-0000-4000-8000-0000000000aa" },
  { id: "10000000-0000-4000-8000-000000000002", name: "Elsa", birthdate: "1993-01-01", profile_id: "00000000-0000-4000-8000-0000000000bb" },
  { id: "10000000-0000-4000-8000-000000000003", name: "Nino", birthdate: "2025-01-01", profile_id: null },
];
export const COLLATERALS = ["Agathe", "Marie-Rose", "Marie-Claude", "Lucien Tissot", "Odette Tissot", "Colette Vial"];
export const FAMILY_INPUT: TreeInput = {
  people: [
    { name: "Hugo", last_name: "Delmas", sex: "m", parents: ["Alain Delmas", "Marie-Jeanne Roche"], siblings: ["Clara Delmas"] },
    { name: "Alain Delmas", sex: "m", birth: "1950", to_check: "Son père", parents: ["Renée Pascal"], siblings: ["Yves Delmas", "Marc Delmas"] },
    { name: "Renée Pascal", sex: "f", married_name: "Delmas", birth: "1931", death: "2017", to_check: "Lieu de naissance" },
    { name: "Marie-Jeanne Roche", sex: "f", birth: "1960", birth_place: "Lyon", parents: ["Henri Roche", "Odette Vial"] },
    { name: "Henri Roche", sex: "m", birth: "1927", death: "~2016", to_check: "Ses parents" },
    { name: "Odette Vial", sex: "f", married_name: "Roche", birth: "1934", birth_place: "Lyon", parents: ["Émile Vial", "Suzanne Tissot"], siblings: ["Colette Vial"] },
    { name: "Émile Vial", sex: "m", birth: "1904", deceased: true, parents: ["Auguste Vial", "Blanche"] },
    { name: "Suzanne Tissot", sex: "f", birth: "1908", deceased: true, parents: ["Louis Tissot", "Jeanne"], siblings: ["Lucien Tissot", "Odette Tissot"] },
    { name: "Auguste Vial", sex: "m", deceased: true },
    { name: "Blanche", sex: "f", deceased: true },
    { name: "Louis Tissot", sex: "m", deceased: true },
    { name: "Jeanne", sex: "f", deceased: true },
    { name: "Agathe", sex: "f", parents: ["Auguste Vial", "Blanche"] },
    { name: "Marie-Rose", sex: "f", parents: ["Agathe"] },
    { name: "Marie-Claude", sex: "f", parents: ["Marie-Rose"] },
  ],
  couples: [{ a: "Henri Roche", b: "Odette Vial" }],
  stories: [{ about: ["Odette Vial"], text: "Le bal du village." }],
};
