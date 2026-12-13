/** Runs before paint so a saved dark preference doesn't flash the light theme first. Light is the default. */
export const THEME_SCRIPT = `try{if(localStorage.getItem("theme")==="dark")document.documentElement.classList.add("dark")}catch(e){}`;
