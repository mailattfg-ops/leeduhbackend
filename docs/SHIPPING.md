# Shipping

UAE only: seven emirates, each configured in Admin → Shipping.

| Field | Empty means |
|---|---|
| Enabled | Emirate not served |
| Standard charge | Delivery unavailable (never "free") |
| Express charge | No express option |
| Free over | No free delivery |
| Minimum | No minimum order |
| Delivery note | Nothing shown. Use it for areas you do not serve. |

The free-delivery amount is checked after discounts and applies to standard delivery only. **All emirates start switched off** because the rates and threshold have not been confirmed. The original site's AED 500 was hardcoded in several places and is not carried over.

Courier details are typed in by staff when they ship a paid order, and can be corrected later: courier, tracking number and link, reference, expected date and a note. No courier integration exists; it would fill in the same `Shipment` record. Customers see the tracking on the order page and by email.

Documents (Admin → Orders): order summary, packing slip, and a numbered tax invoice, each in English and Arabic. Without a choice, the order's own language is used. The invoice is available only for a paid order when VAT status is "registered" with a TRN and legal name. An issued invoice keeps the legal name, address and VAT treatment of that moment. Have an accountant approve its layout and the Arabic wording first.
