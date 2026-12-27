"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveFoodPreferences } from "./profile-actions";

const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
const dietOptions = ["veg", "jain", "eggetarian", "nonveg"] as const;
const allergenOptions = [
  ["dairy", "Dairy"],
  ["egg", "Egg"],
  ["gluten", "Gluten"],
  ["peanut", "Peanut"],
  ["shellfish", "Shellfish"],
  ["soy", "Soy"],
  ["tree_nut", "Tree nuts"],
] as const;

export default function FoodPreferences({
  initialCity,
  initialDiet,
  initialAllergens,
  initialBudget,
}: {
  initialCity: string;
  initialDiet: string | null;
  initialAllergens: string[];
  initialBudget: number | null;
}) {
  const router = useRouter();
  const [city, setCity] = useState(initialCity);
  const [diet, setDiet] = useState(initialDiet ?? "");
  const [allergens, setAllergens] = useState<string[]>(initialAllergens);
  const [budget, setBudget] = useState(String(initialBudget ?? 500));
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  function toggleAllergen(value: string, checked: boolean) {
    setAllergens((current) => checked
      ? [...new Set([...current, value])]
      : current.filter((item) => item !== value));
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData();
    formData.set("city", city);
    formData.set("diet", diet);
    formData.set("budget", budget);
    allergens.forEach((value) => formData.append("allergens", value));

    setMessage("");
    startTransition(async () => {
      const result = await saveFoodPreferences(formData);
      setMessage(result.success
        ? "Food preferences saved. A city change requires a new delivery location."
        : result.error);
      if (result.success) router.refresh();
    });
  }

  return (
    <section className="profile-card food-preferences">
      <h2>Food preferences</h2>
      <p className="profile-footnote">
        These saved rules are enforced by the order contract for every cart update and preview.
      </p>
      <form onSubmit={submit} className="mcp-token-form">
        <label>
          City
          <select value={city} onChange={(event) => setCity(event.target.value)} required>
            {cities.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label>
          Dietary preference
          <select value={diet} onChange={(event) => setDiet(event.target.value)} required>
            <option value="" disabled>Select your diet</option>
            {dietOptions.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <fieldset className="allergen-fieldset">
          <legend>Allergens to avoid</legend>
          <div className="allergen-options">
            {allergenOptions.map(([value, label]) => (
              <label className="allergen-option" key={value}>
                <input
                  type="checkbox"
                  checked={allergens.includes(value)}
                  onChange={(event) => toggleAllergen(value, event.target.checked)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label>
          Default order budget (₹)
          <input
            type="number"
            min="1"
            max="100000"
            step="1"
            required
            value={budget}
            onChange={(event) => setBudget(event.target.value)}
          />
        </label>
        <p className="profile-footnote">
          Finish any items in your active cart before changing saved food preferences. Changing city clears the old delivery address and coordinates.
        </p>
        <button type="submit" className="signout-button" disabled={pending}>
          {pending ? "Saving..." : "Save food preferences"}
        </button>
      </form>
      {message && <p className="notice" role="status">{message}</p>}
    </section>
  );
}
