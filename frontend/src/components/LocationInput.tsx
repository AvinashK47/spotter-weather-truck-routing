import { useEffect, useId, useRef, useState } from 'react';
import { MapPin, Loader2, X } from 'lucide-react';
import { searchLocations } from '../api';
import type { GeoLocation } from '../types';

interface LocationInputProps {
  label: string;
  placeholder: string;
  value: string;
  onChangeText: (text: string) => void;
  onSelectLocation: (loc: GeoLocation) => void;
  accentColor?: string;
}

export function LocationInput({
  label,
  placeholder,
  value,
  onChangeText,
  onSelectLocation,
  accentColor = '#2dd4bf',
}: LocationInputProps) {
  const inputId = useId();
  const listboxId = useId();
  const [suggestions, setSuggestions] = useState<GeoLocation[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const userTypedRef = useRef(false);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (!userTypedRef.current) {
      return;
    }
    userTypedRef.current = false;
    const q = value.trim();
    if (q.length < 3) {
      setSuggestions([]);
      setStatusMessage(null);
      setActiveIndex(-1);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setStatusMessage(null);
      try {
        const res = await searchLocations(q, controller.signal);
        setSuggestions(res);
        setActiveIndex(-1);
        if (document.activeElement === inputRef.current) {
          setOpen(true);
        }
        if (res.length === 0) {
          setStatusMessage('No matching places found');
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setSuggestions([]);
        setStatusMessage('Location lookup unavailable — you can still submit text');
        if (document.activeElement === inputRef.current) {
          setOpen(true);
        }
      } finally {
        setLoading(false);
      }
    }, 320);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value]);

  const selectItem = (item: GeoLocation) => {
    userTypedRef.current = false;
    onSelectLocation(item);
    onChangeText(item.label);
    setOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && suggestions.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActiveIndex(0);
      return;
    }
    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1 < suggestions.length ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 >= 0 ? prev - 1 : suggestions.length - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0 && suggestions[activeIndex]) {
      e.preventDefault();
      selectItem(suggestions[activeIndex]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  return (
    <div className="loc-field" ref={containerRef}>
      <label className="field-label" htmlFor={inputId}>
        {label}
      </label>
      <div className="input-wrap">
        <MapPin
          className="input-icon"
          size={15}
          style={{ color: accentColor }}
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          value={value}
          placeholder={placeholder}
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={
            activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined
          }
          onChange={(e) => {
            userTypedRef.current = true;
            onChangeText(e.target.value);
          }}
          onFocus={() => {
            if (suggestions.length > 0 || statusMessage) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className="text-input has-clear"
          autoComplete="off"
        />
        {loading && (
          <Loader2 className="input-spinner" size={14} aria-hidden="true" />
        )}
        {!loading && value.length > 0 && (
          <button
            type="button"
            className="input-clear-btn"
            aria-label={`Clear ${label}`}
            onClick={() => {
              onChangeText('');
              setSuggestions([]);
              setStatusMessage(null);
              setOpen(false);
              inputRef.current?.focus();
            }}
          >
            <X size={13} aria-hidden="true" />
          </button>
        )}
      </div>

      {open && (suggestions.length > 0 || statusMessage) && (
        <ul id={listboxId} role="listbox" className="suggestions-list">
          {suggestions.map((item, idx) => (
            <li
              key={`${item.lat}-${item.lon}-${idx}`}
              id={`${listboxId}-opt-${idx}`}
              role="option"
              aria-selected={idx === activeIndex}
            >
              <button
                type="button"
                className={`suggestion-btn ${idx === activeIndex ? 'is-highlighted' : ''}`}
                onClick={() => selectItem(item)}
              >
                {item.label}
              </button>
            </li>
          ))}
          {suggestions.length === 0 && statusMessage && (
            <li className="suggestion-status">{statusMessage}</li>
          )}
        </ul>
      )}
    </div>
  );
}
