fetch("matches.json")
    .then(response => {
        if (!response.ok) throw new Error(response.status);
        return response.json();
    })
    .then(result => {
    })
    .catch(error => console.error(error));
