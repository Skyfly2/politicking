// Mirrors contracts/CONTRACT.md — keep in sync.
export type Party = "D" | "R" | "I";
export type Chamber = "house" | "senate";

export type Member = {
  id: string;
  name: string;
  first: string;
  last: string;
  party: Party;
  chamber: Chamber;
  state: string;
  district: number | null;
  districtKey: string | null;
  fecIds: string[];
  icpsr: number | null;
  photo: string;
  url: string | null;
  twitter: string | null;
  termStart: string;
  termEnd: string;
  senateClass?: number;
};
export type MembersFile = { generatedAt: string; members: Member[] };

export type VotePosition = "Yea" | "Nay" | "Present" | "Not Voting";
export type Vote = {
  rollnumber: number;
  date: string;
  bill: string | null;
  question: string | null;
  description: string | null;
  result: string | null;
  position: VotePosition;
  withParty: boolean | null;
};
export type VotesFile = {
  id: string;
  congress: 119;
  chamber: Chamber;
  stats: { total: number; yea: number; nay: number; missed: number; partyLineRate: number | null };
  votes: Vote[];
};

export type SizeBucket = "$200 and under" | "$200.01-$499" | "$500-$999" | "$1000-$1999" | "$2000 and over";
export type Finance = {
  cycle: number;
  candidateId: string;
  totals: {
    receipts: number;
    disbursements: number;
    cashOnHand: number | null;
    individualItemized: number;
    individualUnitemized: number;
    pacContributions: number;
    partyContributions: number;
    candidateSelfFunding: number;
  };
  bySize: Array<{ bucket: SizeBucket; total: number; pct: number }>;
  outsideSpending: Array<{ committeeName: string; committeeId: string; supportOppose: "support" | "oppose"; total: number; isSuperPac: boolean }>;
  topContributors: Array<{ name: string; total: number; type: "employer" | "pac" | "individual" }>;
};

export type Verdict = "consistent" | "mixed" | "contradictory" | "insufficient-data";
export type IssueComparison = {
  issue: string;
  publicStance: string;
  publicEvidence: Array<{ quote: string; source: string; url: string | null; date: string | null }>;
  legislativeRecord: string;
  recordEvidence: Array<{ bill: string; action: string; date: string | null; url: string | null }>;
  donorInfluence: string;
  alignmentScore: number;
  verdict: Verdict;
};

export type Analysis = {
  summary: string;
  overallAlignment: number;
  donorAlignment: number;
  issues: IssueComparison[];
  topDonorInterests: Array<{ donor: string; industry: string; amount: number | null; position: string; alignedVotes: string }>;
  sponsoredBills: Array<{ bill: string; title: string; status: string | null; url: string | null }>;
  redFlags: string[];
  tags: string[];
};

export type Profile = {
  id: string;
  generatedAt: string;
  model: string;
  status: "complete";
  member: Member;
  partyAlignment?: number | null; // 0-100, % of votes with party majority
  finance: Finance | null;
  analysis: Analysis;
  sources: Array<{ title: string; url: string }>;
};

export type IndexEntry = {
  id: string;
  name: string;
  party: string;
  chamber: string;
  state: string;
  districtKey: string | null;
  overallAlignment: number;
  donorAlignment: number;
  summary: string;
  tags: string[];
  issues: Array<{ issue: string; publicStance: string; verdict: string }>;
};
export type IndexFile = { generatedAt: string; profiles: IndexEntry[] };

export type GenerateResponse = { status: "complete"; profile: Profile } | { status: "error"; error: string };

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type ChatMatch = { id: string; name: string; score: number; reason: string };
export type ChatResponse = { reply: string; matches: ChatMatch[] };

export type DistrictProps = { key: string; state: string; district: number; name: string };
export type StateProps = { state: string; name: string };

// ---------- constituents & connections (v3) ----------
export type ConstituentProfile = {
  key: string;
  name: string;
  source: string;
  year: number;
  population: number;
  medianAge: number | null;
  medianHouseholdIncome: number | null;
  perCapitaIncome: number | null;
  povertyRate: number | null;
  unemploymentRate: number | null;
  uninsuredRate: number | null;
  bachelorsOrHigher: number | null;
  veterans: number | null;
  foreignBorn: number | null;
  over65: number | null;
  under18: number | null;
  homeownership: number | null;
  medianHomeValue: number | null;
  medianRent: number | null;
  race: Array<{ group: string; pct: number }>;
  topIndustries: Array<{ industry: string; pct: number }>;
  national: Partial<Record<string, number>>;
};

export type NetworkPeer = { id: string; name: string; party: string; agreement: number };
export type NetworkFile = {
  id: string;
  committees: Array<{ name: string; role: string | null; subcommittees: string[] }>;
  votingAllies: NetworkPeer[];
  crossPartyAllies: NetworkPeer[];
  leastAligned: NetworkPeer[];
};

export type ConnectionType =
  | "family"
  | "business"
  | "former-employer"
  | "lobbyist"
  | "former-staff"
  | "donor"
  | "organization"
  | "stock-holding"
  | "endorsement"
  | "other";
export type ConnectionsFile = {
  id: string;
  generatedAt: string;
  status: "complete";
  summary: string;
  connections: Array<{
    name: string;
    type: ConnectionType;
    relation: string;
    detail: string;
    memberId?: string | null;
    url: string | null;
    date: string | null;
  }>;
  sources: Array<{ title: string; url: string }>;
};
