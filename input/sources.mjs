// 수집할 API 목록과, 응답 한 줄을 표준 형식으로 바꾸는 규칙.
// 표준 형식의 공통 항목은 기획서 4.3 을 따른다: route(노선), direction(방향), shiftKm(이정, km).
// 원본 응답은 raw 에 그대로 남긴다. 처리 컴포넌트는 raw 가 아니라 표준 항목만 쓴다.

export function num(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// 포털 응답은 x/y 가 위도/경도 관례와 반대인 경우가 있다(기획서 5.1).
// 값의 범위(위도 33~39, 경도 124~132)를 보고 어느 쪽이 위도인지 정한다.
export function coords(a, b) {
  const x = num(a);
  const y = num(b);
  if (x === null || y === null) return { lat: null, lon: null };
  const inLat = (v) => v >= 33 && v <= 39;
  const inLon = (v) => v >= 124 && v <= 132;
  if (inLat(x) && inLon(y)) return { lat: x, lon: y };
  if (inLat(y) && inLon(x)) return { lat: y, lon: x };
  return { lat: null, lon: null };
}

function strip(raw) {
  const { message, code, ...rest } = raw; // 행마다 붙는 안내 항목은 뺀다
  return rest;
}

export const SOURCES = [
  {
    name: "facilities_openings",
    apiPath: "/ctsrMngmEtctPrcd/mdnsOpenPrts",
    normalize: (r) => ({
      route: r.routeNm ?? null, direction: null, shiftKm: num(r.shift),
      headquarters: r.mnof ?? null, branch: r.brof ?? null,
      kind: r.form ?? null, width: num(r.stripBrdt), height: num(r.stripHght), openMethod: r.cutMthd ?? null,
      raw: strip(r),
    }),
  },
  {
    name: "facilities_ramps",
    apiPath: "/ctsrMngmEtctPrcd/emrgRamp",
    normalize: (r) => ({
      route: r.routeNm ?? null, direction: r.drveDrctNm ?? null, shiftKm: num(r.shift),
      headquarters: r.mnof ?? null, branch: r.brof ?? null,
      bypassRoad: r.bypsRoad ?? null, frontIc: r.frwdIc ?? null, backIc: r.bgwdIc ?? null,
      raw: strip(r),
    }),
  },
  {
    name: "facilities_bypass",
    apiPath: "/ctsrMngmEtctPrcd/bypsRoad",
    normalize: (r) => ({
      route: r.stRouteNm ?? null, direction: null, shiftKm: null,
      headquarters: r.mnof ?? null, branch: r.brof ?? null,
      startRoute: r.stRouteNm ?? null, startIc: r.stIc ?? null, endRoute: r.edRouteNm ?? null, endIc: r.edIc ?? null,
      distance: num(r.bypsDist), path: r.bypsPath ?? null,
      raw: strip(r),
    }),
  },
  {
    name: "facilities_rescue",
    apiPath: "/ctsrMngmEtctPrcd/prmpHelpOrg",
    normalize: (r) => ({
      route: r.routeNm ?? null, direction: null, shiftKm: null,
      headquarters: r.mnof ?? null, branch: r.brof ?? null,
      icJct: r.icJct ?? null, orgType: r.orgCtgr ?? null, orgName: r.orgNm ?? null,
      phone: r.phoneNum ?? null, address: r.addr ?? null,
      raw: strip(r),
    }),
  },
  {
    name: "facilities_entry",
    apiPath: "/entryCtrl/entryCtrlRtUpsoGrp",
    normalize: (r) => ({
      route: r.lineName ?? null, direction: null, shiftKm: null,
      routeCode: r.lineCode ?? null, stationName: r.unitName ?? null, stationCode: r.unitCode ?? null,
      ...coords(r.xValue, r.yValue),
      normalLanes: num(r.normalLine), step1Lanes: num(r.step1Line), step2Lanes: num(r.step2Line),
      controlled: r.ctrlYn ?? null, controlRegisteredAt: r.ctrlRegDtm ?? null,
      raw: strip(r),
    }),
  },
  {
    name: "facilities_vms",
    apiPath: "/vms/vmsMessageSrch",
    normalize: (r) => ({
      route: r.routeName ?? null, direction: r.updownType ?? null, shiftKm: num(r.vmsShift),
      routeCode: r.routeNo ?? null, vmsId: r.vmsId ?? null, centerName: r.centerName ?? null,
      line1: r.vmsMessage ?? null, line2: r.vmsMessage2 ?? null,
      ...coords(r.xCoord, r.yCoord), stdLink: r.stdLink ?? null,
      raw: strip(r),
    }),
  },
  {
    // 지도에 쓰는 IC·JC 위치
    name: "facilities_ic",
    apiPath: "/locationinfo/locationinfoIc",
    normalize: (r) => ({
      route: r.routeName ?? null, direction: null, shiftKm: null,
      routeCode: r.routeNo ?? null, icCode: r.icCode ?? null, icName: r.icName ?? null,
      ...coords(r.xValue, r.yValue),
      raw: strip(r),
    }),
  },
  {
    // 돌발상황 입력. 이정(km) 대신 지점 이름과 좌표가 온다(기획서 5.2).
    name: "events",
    apiPath: "/burstInfo/realTimeSms",
    normalize: (r) => ({
      // 포털 응답은 이름이 서로 바뀌어 있다: nosunNM 에는 노선 코드("0550"), roadNM 에는 노선 이름("중앙선")이 온다.
      route: r.roadNM ?? null, routeCode: r.nosunNM ?? null, direction: r.startEndTypeCode ?? null, shiftKm: null,
      pointName: r.accPointNM ?? null, accidentType: r.accType ?? null,
      occurredDate: r.accDate ?? null, occurredHour: r.accHour ?? null,
      processName: r.accProcessNM ?? null, text: r.smsText ?? null,
      ...coords(r.latitude, r.altitude),
      raw: strip(r),
    }),
  },
];

// 과거 이력은 날짜(iDate)를 지정해 따로 받는다(input/history.mjs). 좌표 없이 지점명과 문구가 온다.
export const HISTORY = {
  name: "history",
  apiPath: "/burstInfo/smsHistory",
  numOfRows: 99, // 더 크게 요청해도 99건만 온다
  normalize: (r) => ({
    routeCode: r.route ?? null, direction: r.upDownType ?? null, pointName: r.section ?? null,
    type: r.burstTypeCd ?? null, state: r.burstStateNm ?? null,
    date: r.oDate ?? null, time: r.oTime ?? null, text: r.content ?? null, congestionKm: num(r.cngsLength),
    raw: strip(r),
  }),
};

// traffic_15min(15분 구간교통량)은 2차 과제용이라 이번 입력 컴포넌트에는 넣지 않았다.
