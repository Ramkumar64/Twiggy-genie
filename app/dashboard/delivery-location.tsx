"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveDeliveryLocation } from "./profile-actions";

export default function DeliveryLocation({
  initialAddress,
  initialLat,
  initialLng,
}: {
  initialAddress: string | null;
  initialLat: number | null;
  initialLng: number | null;
}) {
  const router = useRouter();
  const [address, setAddress] = useState(initialAddress ?? "");
  const [lat, setLat] = useState(initialLat === null ? "" : String(initialLat));
  const [lng, setLng] = useState(initialLng === null ? "" : String(initialLng));
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const [locating, setLocating] = useState(false);

  function useDeviceLocation() {
    if (!navigator.geolocation) {
      setMessage("This browser does not support location access.");
      return;
    }
    setLocating(true);
    setMessage("");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLat(position.coords.latitude.toFixed(6));
        setLng(position.coords.longitude.toFixed(6));
        setLocating(false);
      },
      () => {
        setMessage("Location access was unavailable. Enter coordinates manually.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData();
    formData.set("delivery_address", address);
    formData.set("delivery_lat", lat);
    formData.set("delivery_lng", lng);
    startTransition(async () => {
      const result = await saveDeliveryLocation(formData);
      setMessage(result.success ? "Delivery location saved." : result.error);
      if (result.success) router.refresh();
    });
  }

  return (
    <section className="profile-card">
      <h2>Delivery location</h2>
      <p className="profile-footnote">
        Twiggy Genie uses these coordinates to estimate travel time. You can allow browser location access or enter map coordinates manually.
      </p>
      <form onSubmit={submit} className="mcp-token-form">
        <label>
          Delivery address
          <input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            minLength={5}
            maxLength={250}
            placeholder="House / street, area, city"
            required
          />
        </label>
        <label>
          Latitude
          <input
            value={lat}
            onChange={(event) => setLat(event.target.value)}
            type="number"
            min="-90"
            max="90"
            step="any"
            required
          />
        </label>
        <label>
          Longitude
          <input
            value={lng}
            onChange={(event) => setLng(event.target.value)}
            type="number"
            min="-180"
            max="180"
            step="any"
            required
          />
        </label>
        <div className="button-row">
          <button type="button" className="signout-button" onClick={useDeviceLocation} disabled={locating || pending}>
            {locating ? "Getting location..." : "Use my device location"}
          </button>
          <button type="submit" className="signout-button" disabled={pending || locating}>
            {pending ? "Saving..." : "Save delivery location"}
          </button>
        </div>
      </form>
      {message && <p className="notice">{message}</p>}
      <p className="profile-footnote">
        ETA is an estimate using straight-line distance adjusted by a road factor and assumed average city speed. It is not live traffic routing.
      </p>
    </section>
  );
}
