import axios from "axios";
import { url } from "../../consts";

interface ScheduleCard {
  scheduleId: string;
  jobId: string;
  externalJobTitle: string;
  hireStartDate: string;
  hoursPerWeek: number;
  city: string;
  state: string;
  postalCode: string;
  basePayL10N: string;
  signOnBonusL10N: string;
  totalPayRateL10N: string;
  firstDayOnSiteL10N: string;
}

interface SearchScheduleResponse {
  data: {
    searchScheduleCards: {
      nextToken?: string;
      scheduleCards: ScheduleCard[];
    };
  };
}

export async function getSchedulesForJob(
  jobId: string,
  headers: Record<string, string>
): Promise<ScheduleCard[] | null> {
  const graphqlQuery = `
    query searchScheduleCards($searchScheduleRequest: SearchScheduleRequest!) {
      searchScheduleCards(searchScheduleRequest: $searchScheduleRequest) {
        nextToken
        scheduleCards {
          scheduleId
          jobId
          externalJobTitle
          hireStartDate
          hoursPerWeek
          city
          state
          postalCode
          basePayL10N
          signOnBonusL10N
          totalPayRateL10N
          firstDayOnSiteL10N
        }
      }
    }
  `;

  const today = new Date().toISOString().split("T")[0]; // YYYY-MM-DD

  const variables = {
    searchScheduleRequest: {
      locale: "en-CA",
      country: "Canada",
      keyWords: "",
      equalFilters: [],
      containFilters: [{ key: "isPrivateSchedule", val: ["false"] }],
      rangeFilters: [{ key: "hoursPerWeek", range: { minimum: 0, maximum: 80 } }],
      orFilters: [],
      dateFilters: [{ key: "firstDayOnSite", range: { startDate: today } }],
      sorters: [{ fieldName: "totalPayRateMax", ascending: "false" }],
      pageSize: 1000,
      jobId,
      consolidateSchedule: true,
    },
  };

  try {
    const response = await axios.post<SearchScheduleResponse>(
      url,
      { query: graphqlQuery, variables },
      { headers }
    );
    return response.status === 200
      ? response.data?.data?.searchScheduleCards?.scheduleCards ?? []
      : null;
  } catch (err: any) {
    console.error("Error fetching schedules:", err.message);
    return null;
  }
}
