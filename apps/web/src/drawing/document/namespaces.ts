export const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

export const MATHML_NAMESPACE = 'http://www.w3.org/1998/Math/MathML';

export const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';

/** `xml:space`, `xml:lang`: SVG reads them, so the sanitizer judges them as it does SVG's own. */
export const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

/** Where every `xmlns` and `xmlns:*` attribute is. */
export const XMLNS_NAMESPACE = 'http://www.w3.org/2000/xmlns/';

/** Inkscape's, whose `inkscape:label` is read as a layer's name and never written (§3, "Layers"). */
export const INKSCAPE_NAMESPACE = 'http://www.inkscape.org/namespaces/inkscape';
