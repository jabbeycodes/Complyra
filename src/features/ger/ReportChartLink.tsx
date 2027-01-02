import { ADMISSION_OWNER_SECTION } from "../../data/ownership";
import { routeHash } from "../../navigation/routes";
import { canViewIndividualReadiness } from "../readiness/useIndividualReadiness";

/**
 * T777: from an event report (GER) to the chart of the person it is about,
 * on the report's page, the home's Reporting tab and the phone's reports; and
 * from a shift note on the phone.
 * `person` is looked up among the people this viewer can read; with none there
 * is no link, because the chart would refuse to open and there is no name to
 * give. (Reading reports already takes the permission that opens charts.) It
 * lands on `section`, or else on the ISP admission owner for the roles whose
 * chart has it.
 */
export default function ReportChartLink({
  person,
  roleKey,
  className,
  section,
}: {
  person: { id: string; name: string } | undefined;
  roleKey: string;
  className: string;
  section?: string;
}) {
  if (!person) return null;
  const anchor = section ?? (canViewIndividualReadiness(roleKey) ? ADMISSION_OWNER_SECTION : undefined);
  return (
    <a className={className} href={routeHash({ page: "Individual chart", individualId: person.id, anchor })}>
      {`Open chart: ${person.name}`}
    </a>
  );
}
