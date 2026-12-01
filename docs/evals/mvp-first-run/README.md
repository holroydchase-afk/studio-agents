# Pantry check

A phone app: mark pantry items plenty, low or out, and see a shopping list of the low and out ones. Sample data only (labeled "sample"), in memory, no network, no accounts.

Made by the MVP-o-matic first supervised dry run (one Claude playing every stage). Built from Building Blocks `create-app` v0.1.0.

## Features
1. Item list with a three-state toggle: tap a row to go plenty, low, out, plenty.
2. Shopping list view: the low and out items.
3. Add an item: type a name, tap "Add item" (blank and duplicate names are refused with words).

## Not in v1
Sync, barcode scan, sharing.

## Run it
```
cd app && npm install
npx expo start        # scan with Expo Go (NOT yet opened on a phone: phone proof pending)
npm run typecheck && npm test && npm run export:web
```

## Claims
Only these are shown by tests: marking 3 items low puts those 3 on the shopping list. It has not been opened on a phone.

## I assumed
- Three states cycle on tap (plenty, low, out, back to plenty) rather than a picker.
- "Out" items belong on the shopping list as well as "low".
- Item names are unique, ignoring case.
- Starting items are five labeled sample items, all plenty.
- Nothing persists between launches (idea said no accounts or network; storage was not mentioned).
- Easy view stays as create-app provides it (a toggle at the bottom).

## v2
- Save the list on the phone between launches.
- Rename and delete items.
- Sync, barcode scan, sharing (from Not in v1).
- A one-tap "bought it" that resets an item to plenty from the shopping list.
