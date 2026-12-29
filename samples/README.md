# BidLens analysis fixtures

These plain-text files are synthetic and contain no real buyer, supplier, tender, or pricing data.

- `mock_tender.txt`: example requirements, a submission deadline, a delivery term, warranty, and a TND budget estimate.
- `mock_bid_alpha.txt`: a mock offer with evidence excerpts, a shorter delivery period, and a labelled TND grand total.
- `mock_bid_beta.txt`: a mock offer with a lower quoted total but a longer delivery period and a shorter warranty.

Use them to exercise the analysis and comparison API:

```bash
curl -X POST http://localhost:10000/api/bid-analysis/compare \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -F "organization_id=$BIDLENS_ORGANIZATION_ID" \
  -F "tender=@samples/mock_tender.txt" \
  -F "bids=@samples/mock_bid_alpha.txt" \
  -F "bids=@samples/mock_bid_beta.txt"
```

The engine only compares labelled grand totals when all bids use the same identified currency. The example prices are fictional and must not be used as market estimates.
