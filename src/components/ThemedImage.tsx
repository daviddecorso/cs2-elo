interface ThemedImageProps {
    light: string;
    dark?: string;
    size: number;
    className?: string;
    onError: () => void;
}

export const ThemedImage = ({ light, dark, size, className = "", onError }: ThemedImageProps) => {
    const style = { width: size, height: size };
    return (
        <span className="inline-flex items-center justify-center shrink-0" style={style}>
            <img
                src={light}
                alt=""
                loading="lazy"
                onError={onError}
                style={style}
                className={`object-contain shrink-0 ${dark ? "dark:hidden" : ""} ${className}`}
            />
            {dark && (
                <img
                    src={dark}
                    alt=""
                    loading="lazy"
                    onError={onError}
                    style={style}
                    className={`object-contain shrink-0 hidden dark:block ${className}`}
                />
            )}
        </span>
    );
};
