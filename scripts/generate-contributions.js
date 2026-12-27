import { mkdir, writeFile } from 'node:fs/promises';

const USERNAME = 'stathri';
const TOKEN = process.env.CONTRIBUTIONS_TOKEN;
const OUTPUT_DIR = 'dist';

const QUERY = `
    query UserContributionCalendar($login: String!, $from: DateTime!, $to: DateTime!) {
        user(login: $login) {
            contributionsCollection(
                from: $from
                to: $to
                includePrivateContributions: true
            ) {
                contributionCalendar {
                    totalContributions
                    weeks {
                        firstDay
                        contributionDays {
                            date
                            contributionCount
                            contributionLevel
                            weekday
                        }
                    }
                }
            }
        }
    }
`;

const COLORS = {
    light: {
        text: '#57606a',
        muted: '#8c959f',
        empty: '#ebedf0',
        levels: [
            '#fff4d6',
            '#ffe6a3',
            '#ffd36b',
            '#f5bd42',
            '#d99b00'
        ]
    },
    dark: {
        text: '#c9d1d9',
        muted: '#8b949e',
        empty: '#21262d',
        levels: [
            '#3b321e',
            '#66501f',
            '#967020',
            '#c18b20',
            '#fec335'
        ]
    }
};

const LEVEL_INDEX = {
    NONE: -1,
    FIRST_QUARTILE: 0,
    SECOND_QUARTILE: 1,
    THIRD_QUARTILE: 2,
    FOURTH_QUARTILE: 3
};

function escapeXML(value) {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&apos;');
}

function getDateRange() {
    const to = new Date();
    to.setUTCHours(23, 59, 59, 999);

    const from = new Date(to);
    from.setUTCDate(from.getUTCDate() - 364);
    from.setUTCHours(0, 0, 0, 0);

    return {
        from: from.toISOString(),
        to: to.toISOString()
    };
}

async function fetchContributions() {
    if (!TOKEN) {
        throw new Error('CONTRIBUTIONS_TOKEN is not configured');
    }

    const response = await fetch('https://api.github.com/graphql', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${TOKEN}`,
            'Content-Type': 'application/json',
            'User-Agent': 'stathri-contribution-calendar'
        },
        body: JSON.stringify({
            query: QUERY,
            variables: {
                login: USERNAME,
                ...getDateRange()
            }
        })
    });

    const payload = await response.json();

    if (!response.ok || payload.errors?.length) {
        throw new Error(
            payload.errors?.map(error => error.message).join('; ') ||
            `GitHub GraphQL returned HTTP ${response.status}`
        );
    }

    const calendar = payload.data?.user?.contributionsCollection?.contributionCalendar;

    if (!calendar) {
        throw new Error(`No contribution calendar returned for @${USERNAME}`);
    }

    return calendar;
}

function renderCalendar(calendar, theme) {
    const palette = COLORS[theme];
    const weeks = calendar.weeks;

    const cell = 11;
    const gap = 3;
    const step = cell + gap;

    const left = 38;
    const top = 36;

    const width = left + weeks.length * step + 8;
    const height = 154;

    const monthLabels = [];
    let previousMonth = '';

    for (let index = 0; index < weeks.length; index++) {
        const date = new Date(`${weeks[index].firstDay}T00:00:00Z`);
        const month = `${date.getUTCFullYear()}-${date.getUTCMonth()}`;

        if (month !== previousMonth) {
            monthLabels.push({
                x: left + index * step,
                label: date.toLocaleString('en-GB', {
                    month: 'short',
                    timeZone: 'UTC'
                })
            });

            previousMonth = month;
        }
    }

    const months = monthLabels.map(({ x, label }) =>
        `<text x="${x}" y="15" fill="${palette.muted}" font-size="10">${label}</text>`
    ).join('');

    const weekdays = [
        { day: 1, label: 'Mon' },
        { day: 3, label: 'Wed' },
        { day: 5, label: 'Fri' }
    ].map(({ day, label }) =>
        `<text x="0" y="${top + day * step + 9}" fill="${palette.muted}" font-size="10">${label}</text>`
    ).join('');

    const cells = weeks.map((week, weekIndex) =>
        week.contributionDays.map(day => {
            const level = LEVEL_INDEX[day.contributionLevel] ?? -1;
            const color = level < 0
                ? palette.empty
                : palette.levels[level];

            const x = left + weekIndex * step;
            const y = top + day.weekday * step;
            const count = day.contributionCount;

            const description = `${count} contribution${count === 1 ? '' : 's'} on ${day.date}`;

            return `
                <rect
                    x="${x}"
                    y="${y}"
                    width="${cell}"
                    height="${cell}"
                    rx="2"
                    fill="${color}"
                >
                    <title>${escapeXML(description)}</title>
                </rect>
            `;
        }).join('')
    ).join('');

    const legendColors = [
        palette.empty,
        ...palette.levels
    ].map((color, index) =>
        `<rect x="${width - 104 + index * 14}" y="${height - 16}" width="10" height="10" rx="2" fill="${color}"/>`
    ).join('');

    return `<svg
        xmlns="http://www.w3.org/2000/svg"
        width="100%"
        viewBox="0 0 ${width} ${height}"
        role="img"
        aria-label="${calendar.totalContributions} GitHub contributions in the last year"
    >
        <title>${calendar.totalContributions.toLocaleString('en-GB')} contributions in the last year</title>

        <text
            x="0"
            y="17"
            fill="${palette.text}"
            font-size="13"
            font-weight="600"
        >
            ${calendar.totalContributions.toLocaleString('en-GB')} contributions in the last year
        </text>

        ${months}
        ${weekdays}
        ${cells}

        <text
            x="${width - 151}"
            y="${height - 7}"
            fill="${palette.muted}"
            font-size="9"
        >Less</text>

        ${legendColors}

        <text
            x="${width - 18}"
            y="${height - 7}"
            fill="${palette.muted}"
            font-size="9"
            text-anchor="end"
        >More</text>
    </svg>`;
}

async function main() {
    const calendar = await fetchContributions();

    await mkdir(OUTPUT_DIR, { recursive: true });

    const files = {
        light: 'github-contributions.svg',
        dark: 'github-contributions-dark.svg'
    };

    for (const [theme, filename] of Object.entries(files)) {
        await writeFile(
            `${OUTPUT_DIR}/${filename}`,
            renderCalendar(calendar, theme),
            'utf8'
        );
    }

    console.log(`Generated contribution calendars: ${calendar.totalContributions} contributions`);
}

await main();