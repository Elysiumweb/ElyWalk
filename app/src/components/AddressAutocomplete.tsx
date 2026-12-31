import { useEffect, useId, useRef, useState } from 'react';
import { mergeAddressSuggestions, searchAddresses, type AddressSuggestion, type LatLng } from '../lib/directions';
import { establishmentNameScore, normalizePlaceText } from '../lib/establishmentSearch';

interface AddressAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  /** Appelé quand l'utilisateur choisit une adresse dans la liste. */
  onSelect?: (suggestion: AddressSuggestion) => void;
  placeholder?: string;
  label?: string;
  ariaLabel?: string;
  helpText?: string;
  /** Point de référence pour classer les propositions par proximité. */
  near?: LatLng | null;
  /**
   * Suggestions locales déjà chargées par l'écran (établissements
   * partenaires sur la carte…) : elles sont filtrées par leur **nom** au fil
   * de la frappe et proposées devant les résultats distants, sans attendre
   * Photon/Nominatim — on peut ainsi viser « ESIEE Paris » sans connaître
   * son adresse.
   */
  extraSuggestions?: AddressSuggestion[];
  /** Identifiant de test stable. */
  testId?: string;
  autoFocus?: boolean;
  maxLength?: number;
}

/**
 * Champ d'adresse **avec suggestions au fil de la frappe** (Photon /
 * OpenStreetMap, repli Nominatim).
 *
 * Corrige la gêne signalée dans « Rencontres → Adresse » : le champ était un
 * simple `input` sans aide, il fallait donc connaître l'adresse exacte. Ici,
 * chaque frappe (à partir de 3 caractères) interroge l'index d'adresses, les
 * résultats sont classés par proximité, et un choix renseigne le libellé **et**
 * les coordonnées (utilisées ensuite pour l'itinéraire et la carte).
 *
 * Le composant reste un champ texte : si le service ne répond pas, l'utilisateur
 * peut saisir son adresse librement, comme avant.
 */
export default function AddressAutocomplete({
  value,
  onChange,
  onSelect,
  placeholder,
  label,
  ariaLabel,
  helpText,
  near,
  extraSuggestions,
  testId,
  autoFocus,
  maxLength = 200,
}: AddressAutocompleteProps) {
  const listId = useId();
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const skipNextSearch = useRef(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Établissements locaux correspondant au nom tapé : réponse immédiate,
  // sans réseau — la liste est déjà en mémoire côté écran parent.
  const localMatches = (term: string): AddressSuggestion[] => {
    if (!extraSuggestions?.length || term.length < 3) return [];
    const words = normalizePlaceText(term).split(' ').filter(Boolean);
    if (!words.length) return [];
    return extraSuggestions
      .filter((item) => {
        const haystack = normalizePlaceText(`${item.name || ''} ${item.label}`);
        return words.every((word) => haystack.includes(word));
      })
      .sort((a, b) => establishmentNameScore({ name: b.name || b.label, address: b.label, lat: b.lat, lng: b.lng }, term) - establishmentNameScore({ name: a.name || a.label, address: a.label, lat: a.lat, lng: a.lng }, term));
  };

  // Recherche différée (300 ms) : évite un appel par touche.
  useEffect(() => {
    const term = value.trim();
    if (skipNextSearch.current) {
      skipNextSearch.current = false;
      return;
    }
    if (term.length < 3) {
      setSuggestions([]);
      setLoading(false);
      return;
    }
    const locals = localMatches(term);
    if (locals.length) {
      setSuggestions(locals);
      setActiveIndex(-1);
      setOpen(true);
    }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      void searchAddresses(term, { limit: 6, near })
        .then((items) => {
          if (cancelled) return;
          setSuggestions(mergeAddressSuggestions(locals, items));
          setActiveIndex(-1);
          setOpen(locals.length > 0 || items.length > 0);
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value, near?.lat, near?.lng, extraSuggestions]);

  // Ferme la liste au toucher en dehors du champ.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const choose = (suggestion: AddressSuggestion) => {
    skipNextSearch.current = true;
    onChange(suggestion.label);
    onSelect?.(suggestion);
    setOpen(false);
    setSuggestions([]);
    setActiveIndex(-1);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || suggestions.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((i) => (i + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault();
      choose(suggestions[activeIndex]);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className="field address-field" ref={containerRef}>
      {label && <label htmlFor={`${listId}-input`}>{label}</label>}
      <div className="address-input-wrap">
        <input
          id={`${listId}-input`}
          className="input"
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeIndex >= 0 ? `${listId}-opt-${activeIndex}` : undefined}
          aria-label={ariaLabel || label || 'Adresse'}
          autoComplete="off"
          autoFocus={autoFocus}
          value={value}
          maxLength={maxLength}
          placeholder={placeholder || 'Nom d’un lieu ou adresse — ex. ESIEE Paris, 12 rue de Rivoli'}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          onKeyDown={onKeyDown}
          data-testid={testId ? `${testId}-input` : 'address-input'}
        />
        {loading && (
          <span className="address-spinner" aria-hidden="true">
            <span className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />
          </span>
        )}
      </div>

      {open && suggestions.length > 0 && (
        <ul className="address-suggestions" id={listId} role="listbox" aria-label="Adresses proposées" data-testid={testId ? `${testId}-suggestions` : 'address-suggestions'}>
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.id}
              id={`${listId}-opt-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={index === activeIndex ? 'address-suggestion address-suggestion-active' : 'address-suggestion'}
              // `onMouseDown` : le choix est enregistré avant le `blur` du champ.
              onMouseDown={(event) => {
                event.preventDefault();
                choose(suggestion);
              }}
              onClick={() => choose(suggestion)}
              data-testid={testId ? `${testId}-option-${index}` : `address-option-${index}`}
              data-kind={suggestion.kind || ''}
            >
              <span aria-hidden="true">{addressIcon(suggestion)}</span>
              <span className="address-suggestion-label">{suggestion.label}</span>
            </li>
          ))}
        </ul>
      )}

      {helpText && <small className="field-help">{helpText}</small>}
    </div>
  );
}

/**
 * Icône courte selon le type OpenStreetMap renvoyé par le géocodeur
 * (`kind` = valeur `osm_value` Photon / type Nominatim) : un établissement
 * reconnu se distingue d'une simple adresse postale au premier coup d'œil.
 */
function addressIcon(suggestion: AddressSuggestion): string {
  const k = (suggestion.kind || '').toLowerCase();
  if (k === 'establishment') return '🏫';
  if (/(university|school|college|kindergarten|library|education)/.test(k)) return '🎓';
  if (/(cafe|coffee|tea)/.test(k)) return '☕';
  if (/(restaurant|fast_food|food|bistro|brasserie|pizzeria)/.test(k)) return '🍽️';
  if (/(bar|pub|brewery|nightclub)/.test(k)) return '🍺';
  if (/bakery|patisserie|boulangerie/.test(k)) return '🥐';
  if (/(pharmacy|hospital|clinic|dentist|doctors|health|veterinary)/.test(k)) return '💊';
  if (/(fuel|charging|electric_vehicle)/.test(k)) return '⛽';
  if (/parking/.test(k)) return '🅿️';
  if (/(hotel|hostel|guest_house|motel|chalet|camp_site)/.test(k)) return '🏨';
  if (/(museum|theatre|theater|cinema|arts_centre|attraction|gallery)/.test(k)) return '🎭';
  if (/(gym|fitness|sport|stadium|swimming|pitch)/.test(k)) return '🏋️';
  if (/(worship|church|mosque|synagogue|temple|chapel|religion)/.test(k)) return '⛪';
  if (/aerodrome|airport/.test(k)) return '✈️';
  if (/(station|railway|train|tram|subway|metro|halt)/.test(k)) return '🚉';
  if (/bus_stop|bus_station|stop/.test(k)) return '🚌';
  if (/(supermarket|department_store|mall|shop|store|boutique|clothes|marketplace)/.test(k)) return '🛍️';
  if (/(bank|atm|post_office|post_box)/.test(k)) return '🏦';
  if (/(park|garden|playground|nature|forest|beach)/.test(k)) return '🌳';
  if (k === 'house' || k === 'building' || k === 'address' || k === 'residential') return '🏠';
  if (k === 'street' || k === 'road' || k === 'highway') return '🛣️';
  if (k === 'city' || k === 'town' || k === 'village' || k === 'locality') return '🏙️';
  // Lieu nommé sans catégorie reconnue : plutôt un bâtiment/un établissement
  // qu'une épingle générique.
  return suggestion.name ? '🏢' : '📍';
}
