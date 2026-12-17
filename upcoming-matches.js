let ids = [1,2,3,4,5,6,7,8,9,10];
fetch("matches.json")
    .then(response => {
        if (!response.ok) throw new Error(response.status);
        return response.json();
    })
    .then(result => {
        let matches = 0;

        const d = new Date();
        const yyyymmdd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

        for (let i = 0; i < result.matches.length && matches < 10; i++) {

            const matchDateFull = result.matches[i].utcDate;
            const matchDateSorted = matchDateFull.slice(0, 10).replace(/-/g, '');

            if (matchDateSorted > yyyymmdd) {
                matches++;

                const changedMatch = document.getElementById("game" + matches);

                const homeTeam = result.matches[i].homeTeam.name;
                const awayTeam = result.matches[i].awayTeam.name;

                changedMatch.textContent = homeTeam + " vs " + awayTeam;

            for(let match = 0; match < 10; match++){
                const hometeam = getElementById(ids[match]+"hometeam");
                hometeam.textContent = result.matches[i].homeTeam.name;
            }
            }
        }
    })
    .catch(error => console.error(error));
