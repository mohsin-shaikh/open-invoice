import type { CountryPack } from "./types.ts"

const STATES =
  "AL:Alabama,AK:Alaska,AZ:Arizona,AR:Arkansas,CA:California,CO:Colorado,CT:Connecticut,DE:Delaware," +
  "DC:District of Columbia,FL:Florida,GA:Georgia,HI:Hawaii,ID:Idaho,IL:Illinois,IN:Indiana,IA:Iowa," +
  "KS:Kansas,KY:Kentucky,LA:Louisiana,ME:Maine,MD:Maryland,MA:Massachusetts,MI:Michigan," +
  "MN:Minnesota,MS:Mississippi,MO:Missouri,MT:Montana,NE:Nebraska,NV:Nevada,NH:New Hampshire," +
  "NJ:New Jersey,NM:New Mexico,NY:New York,NC:North Carolina,ND:North Dakota,OH:Ohio,OK:Oklahoma," +
  "OR:Oregon,PA:Pennsylvania,RI:Rhode Island,SC:South Carolina,SD:South Dakota,TN:Tennessee," +
  "TX:Texas,UT:Utah,VT:Vermont,VA:Virginia,WA:Washington,WV:West Virginia,WI:Wisconsin," +
  "WY:Wyoming,AS:American Samoa,GU:Guam,MP:Northern Mariana Islands,PR:Puerto Rico," +
  "VI:U.S. Virgin Islands"

const states = STATES.split(",").map((entry) => {
  const [value, label] = entry.split(":")
  return { value, label }
})

export const US: CountryPack = {
  code: "US",
  name: "United States",
  currency: "USD",
  paper_size: "letter",
  states,
  state_label: "State",
  postal_label: "ZIP code",
  tax_id_label: "EIN",
  prints_client_tax_id: false,
  sales_tax_name: "Sales tax",
  tax_levels: [
    { value: "state", label: "State" },
    { value: "county", label: "County" },
    { value: "city", label: "City" },
    { value: "other", label: "Other" },
  ],
  // The expense lines of Schedule C's Part II, 2025.
  expense_categories: [
    { name: "Advertising", line: "8" },
    { name: "Car and truck", line: "9" },
    { name: "Commissions and fees", line: "10" },
    { name: "Contract labor", line: "11" },
    { name: "Depreciation", line: "13" },
    { name: "Employee benefits", line: "14" },
    { name: "Insurance (not health)", line: "15" },
    { name: "Mortgage interest", line: "16a" },
    { name: "Other interest", line: "16b" },
    { name: "Legal and professional services", line: "17" },
    { name: "Office expense", line: "18" },
    { name: "Pension and profit-sharing", line: "19" },
    { name: "Vehicle and equipment rental", line: "20a" },
    { name: "Property rental", line: "20b" },
    { name: "Repairs and maintenance", line: "21" },
    { name: "Supplies", line: "22" },
    { name: "Taxes and licenses", line: "23" },
    { name: "Travel", line: "24a" },
    { name: "Meals", line: "24b" },
    { name: "Utilities", line: "25" },
    { name: "Wages", line: "26" },
    { name: "Other expenses", line: "27b" },
  ],
}
