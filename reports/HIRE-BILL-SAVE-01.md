# Hire-bill save fix

- Daily, hourly and trip hire diesel lines now save one line per vehicle and date. The server checks the pulled hire terms, site, litres, rate and amount, then records the decision with the existing user-and-time audit.
- A failed save now shows the server's reason and re-enables Save. The bill editor keeps the current lines and decisions so the user can retry.
- Monthly hire is unchanged. The focused test confirms the same ₹90,000 monthly line and amount on a new bill.
- Find it under **Vendor Bills → New bill**. Choose a vendor and period to pull daily hire lines; monthly hire lines remain automatic.
- Database: no migration, SQL or data changes.
- Checks: 12 focused test files passed (149 tests); `npm run build` passed. The full suite and production were not checked.
- Not done: publishing. Push the main-branch commit from Replit's Git pane.
