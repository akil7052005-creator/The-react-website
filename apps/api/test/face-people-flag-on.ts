// Imported first by the People page test: Face Recognition and its People page on before config loads.
// FACE_PROVIDER stays the default (Amazon) with no keys: nothing may call it.
import './face-flag-on'

process.env.FACE_PEOPLE_ENABLED = 'true'
